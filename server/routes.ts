import type { Express } from "express";
import express from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { analyzePhotoForTags, extractCreditLineFromEmail } from "./services/gemini";
import { parseEmlFile, saveAttachmentAsPhoto, createPhotoDataFromEml, parseEmailFromCaption } from "./services/eml-parser";
import { getPhotoSubmissionsFromGmail, getGmailAuthUrl, exchangeCodeForTokens } from "./services/gmail";
import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import {
  getDriveAuthUrl,
  exchangeCodeForTokens as driveExchangeTokens,
  testDriveConnection,
  listFolders,
  createFolder,
  registerFolderWatch,
  stopFolderWatch,
  handleDriveWebhook,
  getPhotosFromFolder,
  scheduleWebhookRenewal,
  initializeDriveAuth
} from "./services/google-drive";
import { getOAuthHealth, refreshGmailToken, refreshDriveToken, testGmailConnection } from "./services/oauth-health";
import { writeIptcTagsToPhoto, writeIptcTagsToAllPhotos, closeExiftool } from "./services/iptc-writer";
import { fileSyncService } from "./services/file-sync";
import { calculateBufferHash, calculateFileHash } from "./services/hash-service";
import { aiQueueProcessor } from "./services/ai-queue-processor";
import { ObjectStorageService } from "./objectStorage";
import multer from "multer";
import path from "path";
import fs from "fs";
import sharp from "sharp";
import exifr from "exifr";
import archiver from "archiver";
import { insertPhotoSchema, insertTagSchema, insertPhotoTagSchema, insertStoryCodeSchema } from "@shared/schema";

// Configure multer for file uploads
const upload = multer({
  dest: 'uploads/',
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/tiff', 'image/raw'];
    const allowedEmailTypes = ['message/rfc822', 'application/octet-stream']; // .eml files
    
    if (allowedTypes.includes(file.mimetype) || allowedEmailTypes.includes(file.mimetype) || file.originalname.endsWith('.eml')) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only JPEG, PNG, TIFF, RAW, and EML files are allowed.'));
    }
  }
});

export async function registerRoutes(app: Express): Promise<Server> {
  
  // Start the AI queue processor
  aiQueueProcessor.start();
  
  // Serve photos from App Storage
  app.get('/photos/:filename', async (req, res) => {
    try {
      const objectStorage = new ObjectStorageService();
      const file = await objectStorage.getPhoto(req.params.filename);
      if (!file) {
        return res.status(404).json({ error: "Photo not found" });
      }
      await objectStorage.downloadObject(file, res);
    } catch (error) {
      console.error('Error serving photo:', error);
      res.status(500).json({ error: "Failed to serve photo" });
    }
  });
  
  // Serve thumbnails from App Storage
  app.get('/thumbnails/:filename', async (req, res) => {
    try {
      const objectStorage = new ObjectStorageService();
      const file = await objectStorage.getThumbnail(req.params.filename);
      if (!file) {
        return res.status(404).json({ error: "Thumbnail not found" });
      }
      await objectStorage.downloadObject(file, res);
    } catch (error) {
      console.error('Error serving thumbnail:', error);
      res.status(500).json({ error: "Failed to serve thumbnail" });
    }
  });
  
  // Group routes
  app.get("/api/groups", async (req, res) => {
    try {
      const groups = await storage.getGroupsWithCounts();
      res.json(groups);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch groups" });
    }
  });

  // Legacy magazine endpoint for backward compatibility
  app.get("/api/magazines", async (req, res) => {
    try {
      const groups = await storage.getGroupsWithCounts();
      res.json(groups);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch groups" });
    }
  });

  // Story code routes
  app.get("/api/story-codes", async (req, res) => {
    try {
      const { groupId, magazineId, includeAll } = req.query;
      let storyCodes;
      
      // Support both groupId and magazineId for backward compatibility
      const filterGroupId = groupId || magazineId;
      
      if (filterGroupId) {
        storyCodes = await storage.getStoryCodesByGroup(Number(filterGroupId));
      } else if (includeAll === 'true') {
        // For upload modal and admin purposes - return ALL story codes
        storyCodes = await storage.getAllStoryCodes();
      } else {
        // For filtering purposes - return only story codes currently in use
        storyCodes = await storage.getStoryCodes();
      }
      
      res.json(storyCodes);
    } catch (error) {
      console.error("Error fetching story codes:", error);
      res.status(500).json({ error: "Failed to fetch story codes" });
    }
  });

  app.post("/api/story-codes", async (req, res) => {
    try {
      const storyCodeData = insertStoryCodeSchema.parse(req.body);
      const storyCode = await storage.createStoryCode(storyCodeData);
      res.json(storyCode);
    } catch (error) {
      console.error("Error creating story code:", error);
      res.status(500).json({ error: "Failed to create story code" });
    }
  });



  // Photo routes
  app.get("/api/photos", async (req, res) => {
    try {
      const { groupId, magazineId, storyCodeId, status, source, aiProcessingStatus, favored, search, limit, offset } = req.query;
      
      // Support both groupId and magazineId for backward compatibility
      const filterGroupId = groupId || magazineId;
      
      const filters = {
        ...(filterGroupId && { groupId: Number(filterGroupId) }),
        ...(storyCodeId && { storyCodeId: Number(storyCodeId) }),
        ...(status && { status: String(status) }),
        ...(source && { source: String(source) }),
        ...(aiProcessingStatus && { aiProcessingStatus: String(aiProcessingStatus) }),
        ...(favored !== undefined && { favored: favored === 'true' }),
        ...(search && String(search).trim() && { search: String(search).trim() }),
      };
      
      // Always get total count and paginated photos in parallel
      const [allPhotos, photos] = await Promise.all([
        // Get total count (without pagination)
        storage.getPhotos(filters),
        // Get paginated photos if pagination is requested
        storage.getPhotos({
          ...filters,
          ...(limit && { limit: Number(limit) }),
          ...(offset && { offset: Number(offset) }),
        })
      ]);
      
      // Return photos with total count always included
      res.json({
        data: photos,
        totalCount: allPhotos.length,
        count: photos.length
      });
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch photos" });
    }
  });

  // Add route to update content hashes for existing photos
  app.post("/api/photos/update-hashes", async (req, res) => {
    try {
      const photos = await storage.getPhotos();
      let updated = 0;
      let skipped = 0;
      const errors = [];
      
      console.log(`Starting hash update for ${photos.length} photos...`);
      
      for (const photo of photos) {
        // Update all placeholder hashes and missing hashes
        if (!photo.contentHash || photo.contentHash.startsWith('placeholder_')) {
          console.log(`Photo ${photo.id} needs hash update (current: ${photo.contentHash})`);
        } else {
          console.log(`Photo ${photo.id} already has real hash: ${photo.contentHash}`);
          skipped++;
          continue;
        }
        
        if (photo.filePath) {
          try {
            // Calculate hash for existing photo
            const absolutePath = path.isAbsolute(photo.filePath) 
              ? photo.filePath 
              : path.resolve(process.cwd(), photo.filePath);
            
            console.log(`Processing photo ${photo.id}: ${absolutePath}`);
            
            if (fs.existsSync(absolutePath)) {
              const contentHash = await calculateFileHash(absolutePath);
              await storage.updatePhoto(photo.id, { contentHash });
              console.log(`Updated photo ${photo.id} with hash: ${contentHash}`);
              updated++;
            } else {
              console.log(`File not found for photo ${photo.id}: ${absolutePath}`);
              errors.push(`Photo ${photo.id}: File not found at ${absolutePath}`);
            }
          } catch (error) {
            console.error(`Error updating hash for photo ${photo.id}:`, error);
            errors.push(`Photo ${photo.id}: ${error.message}`);
          }
        } else {
          errors.push(`Photo ${photo.id}: No file path`);
        }
      }
      
      console.log(`Hash update complete: ${updated} updated, ${skipped} skipped, ${errors.length} errors`);
      
      res.json({ 
        message: `Updated content hashes for ${updated} photos (${skipped} already had hashes)`,
        updated,
        skipped,
        errors: errors.length > 0 ? errors : undefined
      });
    } catch (error) {
      console.error("Error updating content hashes:", error);
      res.status(500).json({ error: "Failed to update content hashes" });
    }
  });

  app.get("/api/photos/:id", async (req, res) => {
    try {
      const photo = await storage.getPhoto(Number(req.params.id));
      if (!photo) {
        return res.status(404).json({ error: "Photo not found" });
      }
      res.json(photo);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch photo" });
    }
  });

  app.get("/api/photos/:id/thumbnail", async (req, res) => {
    try {
      const photo = await storage.getPhoto(Number(req.params.id));
      if (!photo) {
        return res.status(404).json({ error: "Photo not found" });
      }
      
      // Set aggressive cache headers - thumbnails rarely change
      res.set({
        'Cache-Control': 'public, max-age=86400, immutable', // 24 hours
        'ETag': `"thumb-${photo.id}-${photo.updatedAt?.getTime() || Date.now()}"`,
      });
      
      // Check if this is a cloud path (starts with /) or legacy local path
      const isCloudPath = photo.thumbnailPath.startsWith('/');
      
      if (isCloudPath) {
        // New photos: serve from App Storage
        const objectStorage = new ObjectStorageService();
        const thumbnailFilename = path.basename(photo.thumbnailPath);
        const photoFilename = path.basename(photo.filePath);
        
        // Try to get thumbnail first
        let file = await objectStorage.getThumbnail(thumbnailFilename);
        
        // If thumbnail doesn't exist, fallback to original photo
        if (!file) {
          file = await objectStorage.getPhoto(photoFilename);
        }
        
        if (!file) {
          console.error(`Missing cloud files for photo ${req.params.id}: thumbnail=${photo.thumbnailPath}, original=${photo.filePath}`);
          return res.status(404).json({ error: "Photo files not found" });
        }
        
        await objectStorage.downloadObject(file, res);
      } else {
        // Legacy photos: serve from local filesystem
        const absoluteThumbnailPath = path.isAbsolute(photo.thumbnailPath) 
          ? photo.thumbnailPath 
          : path.resolve(process.cwd(), photo.thumbnailPath);
        
        const absoluteFilePath = path.isAbsolute(photo.filePath) 
          ? photo.filePath 
          : path.resolve(process.cwd(), photo.filePath);
        
        // Check if thumbnail file exists
        if (fs.existsSync(absoluteThumbnailPath)) {
          res.sendFile(absoluteThumbnailPath);
        } else if (fs.existsSync(absoluteFilePath)) {
          // Fallback to original image if thumbnail doesn't exist
          res.sendFile(absoluteFilePath);
        } else {
          console.error(`Missing local files for photo ${req.params.id}: thumbnail=${absoluteThumbnailPath}, original=${absoluteFilePath}`);
          return res.status(404).json({ error: "Photo files not found" });
        }
      }
    } catch (error) {
      console.error(`Error serving thumbnail for photo ${req.params.id}:`, error);
      res.status(500).json({ error: "Failed to serve thumbnail" });
    }
  });

  // Route to serve original images directly
  app.get("/api/photos/:id/original", async (req, res) => {
    try {
      const photo = await storage.getPhoto(Number(req.params.id));
      if (!photo) {
        return res.status(404).json({ error: "Photo not found" });
      }
      
      // Check if this is a cloud path (starts with /) or legacy local path
      const isCloudPath = photo.filePath.startsWith('/');
      
      if (isCloudPath) {
        // New photos: serve from App Storage
        const objectStorage = new ObjectStorageService();
        const photoFilename = path.basename(photo.filePath);
        const file = await objectStorage.getPhoto(photoFilename);
        
        if (!file) {
          console.error(`Missing cloud file for photo ${req.params.id}: ${photo.filePath}`);
          return res.status(404).json({ error: "Original photo file not found" });
        }
        
        await objectStorage.downloadObject(file, res);
      } else {
        // Legacy photos: serve from local filesystem
        const absoluteFilePath = path.isAbsolute(photo.filePath) 
          ? photo.filePath 
          : path.resolve(process.cwd(), photo.filePath);
        
        if (fs.existsSync(absoluteFilePath)) {
          res.sendFile(absoluteFilePath);
        } else {
          console.error(`Missing local file for photo ${req.params.id}: ${absoluteFilePath}`);
          return res.status(404).json({ error: "Original photo file not found" });
        }
      }
    } catch (error) {
      console.error(`Error serving original for photo ${req.params.id}:`, error);
      res.status(500).json({ error: "Failed to serve original photo" });
    }
  });

  app.get("/api/photos/:id/download", async (req, res) => {
    try {
      console.log(`Download request for photo ID: ${req.params.id}`);
      const photo = await storage.getPhoto(Number(req.params.id));
      if (!photo) {
        console.log(`Photo ${req.params.id} not found in database`);
        return res.status(404).json({ error: "Photo not found" });
      }
      
      console.log(`Photo found: ${photo.filename}, filePath: ${photo.filePath}`);
      
      // Set headers for file download
      const originalName = photo.originalName || `${photo.filename}.${photo.format.toLowerCase()}`;
      res.setHeader('Content-Disposition', `attachment; filename="${originalName}"`);
      res.setHeader('Content-Type', 'application/octet-stream');
      
      // Check if this is a cloud path (starts with /) or legacy local path
      const isCloudPath = photo.filePath.startsWith('/');
      
      if (isCloudPath) {
        // New photos: download from App Storage
        const objectStorage = new ObjectStorageService();
        const photoFilename = path.basename(photo.filePath);
        const file = await objectStorage.getPhoto(photoFilename);
        
        if (!file) {
          console.log(`File not found in App Storage: ${photo.filePath}`);
          return res.status(404).json({ error: "Original file not found" });
        }
        
        console.log(`Sending file from App Storage: ${originalName}`);
        await objectStorage.downloadObject(file, res);
      } else {
        // Legacy photos: download from local filesystem
        if (!fs.existsSync(photo.filePath)) {
          console.log(`File not found at path: ${photo.filePath}`);
          return res.status(404).json({ error: "Original file not found" });
        }
        
        console.log(`Sending file from local filesystem: ${originalName}`);
        res.sendFile(path.resolve(photo.filePath));
      }
    } catch (error) {
      console.error('Download error:', error);
      res.status(500).json({ error: "Failed to download photo" });
    }
  });

  // Batch download endpoint - creates zip file of selected photos
  app.post("/api/photos/batch/download", async (req, res) => {
    try {
      const { photoIds } = req.body;
      
      if (!Array.isArray(photoIds) || photoIds.length === 0) {
        return res.status(400).json({ error: "Photo IDs array is required" });
      }

      console.log(`Creating zip for ${photoIds.length} photos`);
      
      // Get all photos
      const photos = await Promise.all(
        photoIds.map(id => storage.getPhoto(Number(id)))
      );
      
      // Filter out null photos
      const validPhotos = photos.filter(photo => photo !== null);

      if (validPhotos.length === 0) {
        return res.status(404).json({ error: "No valid photos found" });
      }

      console.log(`Found ${validPhotos.length} valid photos out of ${photoIds.length} requested`);

      // Set response headers for zip download
      const zipFilename = `photos_${new Date().toISOString().slice(0, 10)}_${validPhotos.length}photos.zip`;
      res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);
      res.setHeader('Content-Type', 'application/zip');

      // Create zip archive
      const archive = archiver('zip', {
        zlib: { level: 9 } // Maximum compression
      });

      // Handle archive errors
      archive.on('error', (err) => {
        console.error('Archive error:', err);
        res.status(500).json({ error: 'Failed to create zip file' });
      });

      // Pipe archive to response
      archive.pipe(res);

      // Download and add each photo to the archive
      const objectStorage = new ObjectStorageService();
      for (const photo of validPhotos) {
        try {
          const originalName = photo.originalName || `${photo.filename}.${photo.format.toLowerCase()}`;
          
          // Check if this is a cloud path (starts with /) or legacy local path
          const isCloudPath = photo.filePath.startsWith('/');
          
          if (isCloudPath) {
            // New photos: download from App Storage
            const photoFilename = path.basename(photo.filePath);
            const file = await objectStorage.getPhoto(photoFilename);
            
            if (!file) {
              console.warn(`Photo file not found in App Storage: ${photo.filePath}, skipping`);
              continue;
            }
            
            // Download file as buffer
            const buffer = await objectStorage.downloadObjectAsBuffer(file);
            
            console.log(`Adding ${originalName} to zip from App Storage`);
            archive.append(buffer, { name: originalName });
          } else {
            // Legacy photos: read from local filesystem
            const absoluteFilePath = path.isAbsolute(photo.filePath) 
              ? photo.filePath 
              : path.resolve(process.cwd(), photo.filePath);
            
            if (!fs.existsSync(absoluteFilePath)) {
              console.warn(`Local photo file not found: ${absoluteFilePath}, skipping`);
              continue;
            }
            
            console.log(`Adding ${originalName} to zip from local filesystem`);
            archive.file(absoluteFilePath, { name: originalName });
          }
        } catch (error) {
          console.error(`Error adding photo ${photo.id} to zip:`, error);
          // Continue with other photos
        }
      }

      // Finalize the archive
      await archive.finalize();
      console.log(`Zip creation completed: ${zipFilename}`);
      
    } catch (error) {
      console.error('Batch download error:', error);
      res.status(500).json({ error: "Failed to create batch download" });
    }
  });

  app.post("/api/photos/upload", upload.array('photos'), async (req, res) => {
    try {
      const files = req.files as Express.Multer.File[];
      if (!files || files.length === 0) {
        return res.status(400).json({ error: "No files uploaded" });
      }

      const { groupId, magazineId, storyCodeId, creditLine, enableAiTagging } = req.body;
      
      // Support both groupId and magazineId for backward compatibility
      const uploadGroupId = groupId || magazineId;
      const uploadedPhotos = [];
      const duplicatePhotos = [];

      for (const file of files) {
        // Check if this is an EML file
        if (file.originalname.endsWith('.eml') || file.mimetype === 'message/rfc822') {
          console.log(`Processing EML file: ${file.originalname}`);
          
          try {
            // Parse the EML file
            const emlData = await parseEmlFile(file.path);
            console.log(`EML parsed successfully, found ${emlData.attachments.length} image attachments`);
            
            // Process each image attachment from the email
            for (const attachment of emlData.attachments) {
              console.log(`Processing attachment: ${attachment.filename}`);
              
              // Calculate content hash for duplicate detection
              const contentHash = calculateBufferHash(attachment.data);
              
              // Check for duplicates
              const duplicateCheck = await storage.checkForDuplicate(contentHash);
              if (duplicateCheck.isDuplicate) {
                console.log(`Duplicate detected for ${attachment.filename}, adding to duplicates list`);
                duplicatePhotos.push({
                  filename: attachment.filename,
                  existingPhoto: duplicateCheck.existingPhoto
                });
                continue; // Skip this attachment
              }
              
              // Generate filename
              const timestamp = Date.now();
              const ext = path.extname(attachment.filename) || '.jpg';
              const filename = `eml_${timestamp}_${attachment.filename}`;
              
              // Extract EXIF data and get image dimensions
              let exifData = {};
              let dimensions = { width: 1920, height: 1080 };
              
              try {
                // Extract EXIF data including caption/description fields
                exifData = await exifr.parse(attachment.data, {
                  ifd0: true,
                  ifd1: true,
                  exif: true,
                  gps: true,
                  icc: true,
                  iptc: true,
                  xmp: true,
                  jfif: true,
                  ihdr: true,
                  iptc: {
                    translateValues: false,
                    reviveValues: false,
                    sanitize: false
                  }
                }) || {};
                
                // Get image metadata with Sharp
                const metadata = await sharp(attachment.data).metadata();
                dimensions = {
                  width: metadata.width || 1920,
                  height: metadata.height || 1080
                };

                // Create thumbnail
                const thumbnailBuffer = await sharp(attachment.data)
                  .resize(300, 300, { 
                    fit: 'inside',
                    withoutEnlargement: true 
                  })
                  .jpeg({ quality: 75 })
                  .toBuffer();
                
                // Upload to App Storage
                const objectStorage = new ObjectStorageService();
                const photoPath = await objectStorage.uploadPhoto(attachment.data, filename, attachment.mimeType);
                const thumbnailPath = await objectStorage.uploadThumbnail(thumbnailBuffer, filename, 'image/jpeg');
                
                console.log(`EML: Uploaded to App Storage: ${photoPath}, ${thumbnailPath}`);
                
                // Create photo data with email context
                const photoData = createPhotoDataFromEml(
                  emlData,
                  attachment,
                  photoPath,
                  uploadGroupId ? Number(uploadGroupId) : undefined
                );
                
                // Override dimensions and paths
                photoData.filename = filename;
                photoData.width = dimensions.width;
                photoData.height = dimensions.height;
                photoData.filePath = photoPath;
                photoData.thumbnailPath = thumbnailPath;
                photoData.contentHash = contentHash;
                
                // Extract caption/description from EXIF data
                let exifCaption = null;
                if (exifData) {
                // Try multiple EXIF fields that might contain captions or descriptions
                exifCaption = exifData.ImageDescription || 
                             exifData.UserComment || 
                             exifData.Caption || 
                             exifData.Description ||
                             exifData['Caption-Abstract'] ||
                             exifData.Headline ||
                             exifData.Instructions ||
                             exifData.Comment ||
                             (exifData.iptc && exifData.iptc.Caption) ||
                             (exifData.iptc && exifData.iptc['Caption-Abstract']) ||
                             (exifData.xmp && exifData.xmp.Description) ||
                             (exifData.xmp && exifData.xmp.Caption);
                
                  // Clean up the caption if found
                  if (exifCaption && typeof exifCaption === 'string') {
                    exifCaption = exifCaption.trim();
                    // Remove common EXIF padding characters
                    exifCaption = exifCaption.replace(/\0/g, '').trim();
                    if (exifCaption.length === 0) {
                      exifCaption = null;
                    }
                  }
                }
                
                console.log(`EXIF caption extracted from EML attachment ${attachment.filename}:`, exifCaption ? `"${exifCaption}"` : 'None');

                // Try to parse additional email content from EXIF caption
                let additionalEmailData = null;
                if (exifCaption) {
                  additionalEmailData = parseEmailFromCaption(exifCaption);
                  if (additionalEmailData) {
                    console.log(`Additional email content detected in EXIF caption for ${attachment.filename}`);
                  }
                }

                // Add EXIF data
                photoData.camera = exifData.Make && exifData.Model ? `${exifData.Make} ${exifData.Model}` : undefined;
                photoData.lens = exifData.LensModel || undefined;
                photoData.focalLength = exifData.FocalLength ? `${exifData.FocalLength}mm` : undefined;
                photoData.aperture = exifData.FNumber ? `f/${exifData.FNumber}` : undefined;
                photoData.iso = exifData.ISO ? String(exifData.ISO) : undefined;
                
                // Enable AI tagging for EML imports if specified
                if (enableAiTagging === 'true') {
                  photoData.aiProcessingStatus = 'pending';
                } else {
                  photoData.aiProcessingStatus = 'completed';
                }

                const photo = await storage.createPhoto(photoData);
                uploadedPhotos.push(photo);

                // If story code was selected, add it to the many-to-many relationship
                if (storyCodeId) {
                  await storage.addPhotoStoryCode({
                    photoId: photo.id,
                    storyCodeId: Number(storyCodeId)
                  });
                }

                // AI processing will be handled by the queue processor automatically
                // The photo is created with ai_processing_status = 'pending' and the queue will process it
              } catch (error) {
                console.error('Error processing EML attachment:', error);
                continue; // Skip this attachment if processing fails
              }
            }
            
            // Clean up the temporary EML file
            if (fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }
            
          } catch (error) {
            console.error('Error processing EML file:', error);
            // Clean up the temporary file
            if (fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }
            return res.status(400).json({ error: `Failed to process EML file: ${error.message}` });
          }
          
        } else {
          // Handle regular image uploads
          // Generate proper filename with extension
          const fileExtension = path.extname(file.originalname) || '.jpg';
          const filenameWithExtension = file.filename + fileExtension;
          
          // Read file buffer for processing and upload
          const fileBuffer = fs.readFileSync(file.path);
          
          // Calculate content hash for duplicate detection (before processing)
          const contentHash = calculateBufferHash(fileBuffer);
          
          // Check for duplicates early
          const duplicateCheck = await storage.checkForDuplicate(contentHash);
          if (duplicateCheck.isDuplicate) {
            console.log(`Duplicate detected for ${file.originalname}, adding to duplicates list`);
            duplicatePhotos.push({
              filename: file.originalname,
              existingPhoto: duplicateCheck.existingPhoto
            });
            // Clean up the temporary file
            if (fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }
            continue; // Skip this file
          }
          
          // Extract EXIF data and get image dimensions
          let exifData = {};
          let dimensions = { width: 1920, height: 1080 };
          let photoPath: string;
          let thumbnailPath: string;
          
          try {
            // Extract EXIF data including caption/description fields
            exifData = await exifr.parse(fileBuffer, {
              ifd0: true,
              ifd1: true,
              exif: true,
              gps: true,
              icc: true,
              iptc: true,
              xmp: true,
              jfif: true,
              ihdr: true,
              iptc: {
                translateValues: false,
                reviveValues: false,
                sanitize: false
              }
            }) || {};
            
            // Get image metadata with Sharp
            const metadata = await sharp(fileBuffer).metadata();
            dimensions = {
              width: metadata.width || 1920,
              height: metadata.height || 1080
            };

            // Create thumbnail buffer
            const thumbnailBuffer = await sharp(fileBuffer)
              .resize(300, 300, { 
                fit: 'inside',
                withoutEnlargement: true 
              })
              .jpeg({ quality: 75 })
              .toBuffer();
            
            // Upload to App Storage
            const objectStorage = new ObjectStorageService();
            photoPath = await objectStorage.uploadPhoto(fileBuffer, filenameWithExtension, file.mimetype);
            thumbnailPath = await objectStorage.uploadThumbnail(thumbnailBuffer, filenameWithExtension, 'image/jpeg');
            
            console.log(`Uploaded to App Storage: ${photoPath}, ${thumbnailPath}`);
          } catch (error) {
            console.error('Error processing image:', error);
            // Clean up temp file and re-throw
            if (fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }
            throw error;
          }
          
          // Clean up temporary multer file
          if (fs.existsSync(file.path)) {
            fs.unlinkSync(file.path);
          }

          // Extract caption/description from EXIF data
          let exifCaption = null;
          if (exifData) {
            // Try multiple EXIF fields that might contain captions or descriptions
            exifCaption = exifData.ImageDescription || 
                         exifData.UserComment || 
                         exifData.Caption || 
                         exifData.Description ||
                         exifData['Caption-Abstract'] ||
                         exifData.Headline ||
                         exifData.Instructions ||
                         exifData.Comment ||
                         (exifData.iptc && exifData.iptc.Caption) ||
                         (exifData.iptc && exifData.iptc['Caption-Abstract']) ||
                         (exifData.xmp && exifData.xmp.Description) ||
                         (exifData.xmp && exifData.xmp.Caption);
            
            // Clean up the caption if found
            if (exifCaption && typeof exifCaption === 'string') {
              exifCaption = exifCaption.trim();
              // Remove common EXIF padding characters
              exifCaption = exifCaption.replace(/\0/g, '').trim();
              if (exifCaption.length === 0) {
                exifCaption = null;
              }
            }
          }
          
          console.log(`EXIF caption extracted for ${file.originalname}:`, exifCaption ? `"${exifCaption}"` : 'None');

          // Try to parse email content from EXIF caption
          let emailData = null;
          if (exifCaption) {
            emailData = parseEmailFromCaption(exifCaption);
            if (emailData) {
              console.log(`Email content detected in EXIF caption for ${file.originalname}`);
            }
          }

          const photoData = insertPhotoSchema.parse({
            filename: filenameWithExtension,
            originalName: file.originalname,
            size: file.size,
            format: file.mimetype.split('/')[1].toUpperCase(),
            width: dimensions.width,
            height: dimensions.height,
            filePath: photoPath,
            thumbnailPath: thumbnailPath,
            groupId: uploadGroupId ? Number(uploadGroupId) : undefined,
            storyCodeId: storyCodeId ? Number(storyCodeId) : undefined,
            creditLine: creditLine || undefined,
            source: 'manual_upload',
            contentHash: contentHash,
            
            // Add email metadata if found in EXIF caption
            emailFrom: emailData?.headers.from || undefined,
            emailSubject: emailData?.headers.subject || undefined,
            emailDate: emailData?.headers.date || undefined,
            emailTo: emailData?.headers.to || undefined,
            emailContentMarkdown: emailData?.contentMarkdown || undefined,
            
            // Extract EXIF camera data
            camera: exifData.Make && exifData.Model ? `${exifData.Make} ${exifData.Model}` : undefined,
            lens: exifData.LensModel || undefined,
            focalLength: exifData.FocalLength ? `${exifData.FocalLength}mm` : undefined,
            aperture: exifData.FNumber ? `f/${exifData.FNumber}` : undefined,
            iso: exifData.ISO ? String(exifData.ISO) : undefined,
            aiProcessingStatus: enableAiTagging === 'true' ? 'pending' : 'completed',
          });

          const photo = await storage.createPhoto(photoData);
          uploadedPhotos.push(photo);

          // If story code was selected, add it to the many-to-many relationship
          if (storyCodeId) {
            await storage.addPhotoStoryCode({
              photoId: photo.id,
              storyCodeId: Number(storyCodeId)
            });
          }

          // If credit line was provided, process it to create credit author records
          if (creditLine && creditLine.trim()) {
            await storage.updatePhotoCreditLine(photo.id, creditLine.trim());
          }

          // AI processing will be handled by the queue processor automatically
          // The photo is created with ai_processing_status = 'pending' and the queue will process it
        }
      }

      res.json({ 
        photos: uploadedPhotos, 
        duplicates: duplicatePhotos,
        message: duplicatePhotos.length > 0 
          ? `${uploadedPhotos.length} files uploaded successfully, ${duplicatePhotos.length} duplicates skipped`
          : "Files uploaded and processed successfully" 
      });
    } catch (error) {
      console.error("Upload error:", error);
      res.status(500).json({ error: "Failed to upload files" });
    }
  });

  app.post("/api/photos/check-duplicate", async (req, res) => {
    try {
      const { contentHash } = req.body;
      if (!contentHash) {
        return res.status(400).json({ error: "Content hash is required" });
      }
      
      const duplicateCheck = await storage.checkForDuplicate(contentHash);
      res.json(duplicateCheck);
    } catch (error) {
      console.error("Error checking for duplicate:", error);
      res.status(500).json({ error: "Failed to check for duplicate" });
    }
  });

  app.put("/api/photos/:id", async (req, res) => {
    try {
      const photoId = Number(req.params.id);
      const updates = req.body;
      
      const updatedPhoto = await storage.updatePhoto(photoId, updates);
      res.json(updatedPhoto);
    } catch (error) {
      res.status(500).json({ error: "Failed to update photo" });
    }
  });

  app.delete("/api/photos/:id", async (req, res) => {
    try {
      const photoId = Number(req.params.id);
      const success = await storage.deletePhoto(photoId);
      
      if (success) {
        res.json({ message: "Photo deleted successfully" });
      } else {
        res.status(404).json({ error: "Photo not found" });
      }
    } catch (error) {
      res.status(500).json({ error: "Failed to delete photo" });
    }
  });

  // Trash management routes
  app.post("/api/photos/:id/trash", async (req, res) => {
    try {
      const photoId = Number(req.params.id);
      const updatedPhoto = await storage.updatePhoto(photoId, { 
        status: 'trashed',
        trashedAt: new Date()
      });
      
      res.json(updatedPhoto);
    } catch (error) {
      res.status(500).json({ error: "Failed to move photo to trash" });
    }
  });

  app.post("/api/photos/:id/restore", async (req, res) => {
    try {
      const photoId = Number(req.params.id);
      const updatedPhoto = await storage.updatePhoto(photoId, { 
        status: 'needs_review',
        trashedAt: null
      });
      
      res.json(updatedPhoto);
    } catch (error) {
      res.status(500).json({ error: "Failed to restore photo from trash" });
    }
  });

  app.get("/api/trash/count", async (req, res) => {
    try {
      const photos = await storage.getPhotos({ status: 'trashed' });
      res.json({ count: photos.length });
    } catch (error) {
      res.status(500).json({ error: "Failed to get trash count" });
    }
  });

  app.post("/api/photos/:id/favorite", async (req, res) => {
    try {
      const photoId = Number(req.params.id);
      const photo = await storage.getPhoto(photoId);
      
      if (!photo) {
        return res.status(404).json({ error: "Photo not found" });
      }
      
      const updatedPhoto = await storage.updatePhoto(photoId, { 
        favored: !photo.favored 
      });
      
      res.json(updatedPhoto);
    } catch (error) {
      res.status(500).json({ error: "Failed to toggle favorite" });
    }
  });

  app.get("/api/favorites/count", async (req, res) => {
    try {
      const photos = await storage.getPhotos();
      const favoriteCount = photos.filter(photo => photo.favored).length;
      res.json({ count: favoriteCount });
    } catch (error) {
      res.status(500).json({ error: "Failed to get favorites count" });
    }
  });

  // Tag routes
  app.get("/api/tags", async (req, res) => {
    try {
      const { category } = req.query;
      const tags = category 
        ? await storage.getTagsByCategory(String(category))
        : await storage.getTags();
      res.json(tags);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch tags" });
    }
  });

  app.post("/api/tags", async (req, res) => {
    try {
      const tagData = insertTagSchema.parse(req.body);
      const tag = await storage.createTag(tagData);
      res.json(tag);
    } catch (error) {
      res.status(500).json({ error: "Failed to create tag" });
    }
  });

  // Batch routes - MUST come before individual photo routes to avoid parameter conflicts
  app.post("/api/photos/batch/tags", async (req, res) => {
    try {
      const { photoIds, tagId } = req.body;
      
      if (!Array.isArray(photoIds) || !tagId) {
        return res.status(400).json({ error: "photoIds array and tagId are required" });
      }

      const numericTagId = Number(tagId);
      if (isNaN(numericTagId)) {
        return res.status(400).json({ error: "tagId must be a valid number" });
      }

      const results = [];
      for (const photoId of photoIds) {
        try {
          const numericPhotoId = Number(photoId);
          if (isNaN(numericPhotoId)) {
            results.push({ photoId, success: false, error: "Invalid photo ID" });
            continue;
          }

          const photoTag = await storage.addPhotoTag({
            photoId: numericPhotoId,
            tagId: numericTagId,
            confidence: 1.0,
            verified: false,
          });
          results.push({ photoId, success: true, photoTag });
        } catch (error) {
          // Skip if tag already exists for this photo
          if (error.code === '23505') {
            results.push({ photoId, success: true, skipped: true, reason: "Tag already exists" });
          } else {
            results.push({ photoId, success: false, error: error.message });
          }
        }
      }

      res.json({ results });
    } catch (error) {
      console.error("Batch add tag error:", error);
      res.status(500).json({ error: "Failed to add photo tag" });
    }
  });

  app.post("/api/photos/batch/story-codes", async (req, res) => {
    try {
      const { photoIds, storyCodeId } = req.body;
      
      if (!Array.isArray(photoIds) || !storyCodeId) {
        return res.status(400).json({ error: "photoIds array and storyCodeId are required" });
      }

      const numericStoryCodeId = Number(storyCodeId);
      if (isNaN(numericStoryCodeId)) {
        return res.status(400).json({ error: "storyCodeId must be a valid number" });
      }

      const results = [];
      for (const photoId of photoIds) {
        try {
          const numericPhotoId = Number(photoId);
          if (isNaN(numericPhotoId)) {
            results.push({ photoId, success: false, error: "Invalid photo ID" });
            continue;
          }

          const photoStoryCode = await storage.addPhotoStoryCode({
            photoId: numericPhotoId,
            storyCodeId: numericStoryCodeId,
          });
          results.push({ photoId, success: true, photoStoryCode });
        } catch (error) {
          // Skip if story code already exists for this photo
          if (error.code === '23505') {
            results.push({ photoId, success: true, skipped: true, reason: "Story code already exists" });
          } else {
            results.push({ photoId, success: false, error: error.message });
          }
        }
      }

      res.json({ results });
    } catch (error) {
      console.error("Batch add story code error:", error);
      res.status(500).json({ error: "Failed to add story codes to photos" });
    }
  });

  // Batch remove operations
  app.post("/api/photos/batch/tags/remove", async (req, res) => {
    try {
      const { photoIds, tagId } = req.body;
      
      if (!Array.isArray(photoIds) || !tagId) {
        return res.status(400).json({ error: "photoIds array and tagId are required" });
      }

      const numericTagId = Number(tagId);
      if (isNaN(numericTagId)) {
        return res.status(400).json({ error: "tagId must be a valid number" });
      }

      const results = [];
      for (const photoId of photoIds) {
        try {
          const numericPhotoId = Number(photoId);
          if (isNaN(numericPhotoId)) {
            results.push({ photoId, success: false, error: "Invalid photo ID" });
            continue;
          }

          const success = await storage.removePhotoTag(numericPhotoId, numericTagId);
          results.push({ photoId, success });
        } catch (error) {
          results.push({ photoId, success: false, error: error.message });
        }
      }

      res.json({ results });
    } catch (error) {
      console.error("Batch remove tag error:", error);
      res.status(500).json({ error: "Failed to remove tags from photos" });
    }
  });

  app.post("/api/photos/batch/story-codes/remove", async (req, res) => {
    try {
      const { photoIds, storyCodeId } = req.body;
      
      if (!Array.isArray(photoIds) || !storyCodeId) {
        return res.status(400).json({ error: "photoIds array and storyCodeId are required" });
      }

      const numericStoryCodeId = Number(storyCodeId);
      if (isNaN(numericStoryCodeId)) {
        return res.status(400).json({ error: "storyCodeId must be a valid number" });
      }

      const results = [];
      for (const photoId of photoIds) {
        try {
          const numericPhotoId = Number(photoId);
          if (isNaN(numericPhotoId)) {
            results.push({ photoId, success: false, error: "Invalid photo ID" });
            continue;
          }

          const success = await storage.removePhotoStoryCode(numericPhotoId, numericStoryCodeId);
          results.push({ photoId, success });
        } catch (error) {
          results.push({ photoId, success: false, error: error.message });
        }
      }

      res.json({ results });
    } catch (error) {
      console.error("Batch remove story code error:", error);
      res.status(500).json({ error: "Failed to remove story codes from photos" });
    }
  });

  app.post("/api/photos/batch/status", async (req, res) => {
    try {
      const { photoIds, status } = req.body;
      
      if (!Array.isArray(photoIds) || !status) {
        return res.status(400).json({ error: "photoIds array and status are required" });
      }

      const results = [];
      for (const photoId of photoIds) {
        try {
          const updatedPhoto = await storage.updatePhoto(photoId, { status });
          results.push({ photoId, success: true, photo: updatedPhoto });
        } catch (error) {
          results.push({ photoId, success: false, error: error.message });
        }
      }

      res.json({ results });
    } catch (error) {
      console.error("Batch status update error:", error);
      res.status(500).json({ error: "Failed to update photo statuses" });
    }
  });

  // Batch reprocess endpoint - queues multiple photos for AI reprocessing
  app.post("/api/photos/batch/reprocess", async (req, res) => {
    try {
      const { photoIds, strategy } = req.body;
      
      if (!Array.isArray(photoIds) || !strategy || !['add', 'replace'].includes(strategy)) {
        return res.status(400).json({ error: "photoIds array and strategy ('add' or 'replace') are required" });
      }

      console.log(`Batch reprocessing ${photoIds.length} photos with strategy: ${strategy}`);

      const results = [];
      for (const photoId of photoIds) {
        try {
          const photo = await storage.getPhoto(Number(photoId));
          if (!photo) {
            results.push({ photoId, success: false, error: "Photo not found" });
            continue;
          }

          // Set AI processing status to pending for queue pickup
          await storage.updatePhoto(photoId, { aiProcessingStatus: 'pending' });

          // If strategy is 'replace', remove all AI-generated tags first
          if (strategy === 'replace') {
            const existingTags = photo.tags || [];
            for (const tag of existingTags) {
              if (tag.category === 'ai_generated') {
                await storage.removePhotoTag(photoId, tag.id);
              }
            }
          }

          results.push({ photoId, success: true, message: 'Queued for reprocessing' });
        } catch (error) {
          console.error(`Error processing photo ${photoId}:`, error);
          results.push({ photoId, success: false, error: error.message });
        }
      }

      const successCount = results.filter(r => r.success).length;
      console.log(`Batch reprocess completed: ${successCount}/${photoIds.length} photos queued successfully`);

      res.json({ results, successCount, totalCount: photoIds.length });
    } catch (error) {
      console.error("Batch reprocess error:", error);
      res.status(500).json({ error: "Failed to queue photos for reprocessing" });
    }
  });

  app.post("/api/photos/batch/credit-line", async (req, res) => {
    try {
      const { photoIds, creditLine } = req.body;
      
      if (!Array.isArray(photoIds) || !creditLine) {
        return res.status(400).json({ error: "photoIds array and creditLine are required" });
      }

      const results = [];
      for (const photoId of photoIds) {
        try {
          await storage.updatePhotoCreditLine(photoId, creditLine);
          results.push({ photoId, success: true });
        } catch (error) {
          results.push({ photoId, success: false, error: error.message });
        }
      }

      res.json({ results });
    } catch (error) {
      console.error("Batch update credit line error:", error);
      res.status(500).json({ error: "Failed to update credit lines" });
    }
  });

  app.post("/api/photos/batch/group", async (req, res) => {
    try {
      const { photoIds, groupId } = req.body;
      
      if (!Array.isArray(photoIds)) {
        return res.status(400).json({ error: "photoIds array is required" });
      }

      const results = [];
      for (const photoId of photoIds) {
        try {
          await storage.updatePhoto(photoId, { groupId: groupId === null ? null : Number(groupId) });
          results.push({ photoId, success: true });
        } catch (error) {
          results.push({ photoId, success: false, error: error.message });
        }
      }

      res.json({ results });
    } catch (error) {
      console.error("Batch update group error:", error);
      res.status(500).json({ error: "Failed to update groups" });
    }
  });

  // Photo tag routes  
  app.post("/api/photos/:photoId/tags", async (req, res) => {
    try {
      const photoId = Number(req.params.photoId);
      const { tagId, confidence } = req.body;
      
      const photoTagData = insertPhotoTagSchema.parse({
        photoId,
        tagId: Number(tagId),
        confidence: confidence ? Number(confidence) : undefined,
        verified: false,
      });
      
      const photoTag = await storage.addPhotoTag(photoTagData);
      
      // Automatically write updated tags to IPTC
      try {
        await writeIptcTagsToPhoto(photoId);
      } catch (iptcError) {
        console.error(`Failed to write IPTC tags for photo ${photoId}:`, iptcError);
        // Don't fail the request if IPTC writing fails
      }
      
      res.json(photoTag);
    } catch (error) {
      res.status(500).json({ error: "Failed to add photo tag" });
    }
  });

  app.delete("/api/photos/:photoId/tags/:tagId", async (req, res) => {
    try {
      const photoId = Number(req.params.photoId);
      const tagId = Number(req.params.tagId);
      
      const success = await storage.removePhotoTag(photoId, tagId);
      if (success) {
        // Automatically write updated tags to IPTC
        try {
          await writeIptcTagsToPhoto(photoId);
        } catch (iptcError) {
          console.error(`Failed to write IPTC tags for photo ${photoId}:`, iptcError);
          // Don't fail the request if IPTC writing fails
        }
        
        res.json({ message: "Photo tag removed successfully" });
      } else {
        res.status(404).json({ error: "Photo tag not found" });
      }
    } catch (error) {
      console.error(`Error removing tag ${req.params.tagId} from photo ${req.params.photoId}:`, error);
      res.status(500).json({ error: "Failed to remove photo tag" });
    }
  });

  app.put("/api/photos/:photoId/tags/:tagId/verify", async (req, res) => {
    try {
      const photoId = Number(req.params.photoId);
      const tagId = Number(req.params.tagId);
      const { verified } = req.body;
      
      const success = await storage.updatePhotoTagVerification(photoId, tagId, Boolean(verified));
      if (success) {
        // Automatically write updated tags to IPTC
        try {
          await writeIptcTagsToPhoto(photoId);
        } catch (iptcError) {
          console.error(`Failed to write IPTC tags for photo ${photoId}:`, iptcError);
          // Don't fail the request if IPTC writing fails
        }
        
        res.json({ message: "Photo tag verification updated" });
      } else {
        res.status(404).json({ error: "Photo tag not found" });
      }
    } catch (error) {
      res.status(500).json({ error: "Failed to update photo tag verification" });
    }
  });

  // Photo Story Codes endpoints
  app.post("/api/photos/:id/story-codes", async (req, res) => {
    try {
      const photoId = parseInt(req.params.id);
      const { storyCodeId } = req.body;
      
      const photoStoryCode = await storage.addPhotoStoryCode({
        photoId,
        storyCodeId,
      });
      
      res.json(photoStoryCode);
    } catch (error) {
      console.error("Error adding photo story code:", error);
      res.status(500).json({ error: "Failed to add photo story code" });
    }
  });

  app.delete("/api/photos/:photoId/story-codes/:storyCodeId", async (req, res) => {
    try {
      const photoId = parseInt(req.params.photoId);
      const storyCodeId = parseInt(req.params.storyCodeId);
      
      const success = await storage.removePhotoStoryCode(photoId, storyCodeId);
      
      if (success) {
        res.json({ success: true });
      } else {
        res.status(404).json({ error: "Photo story code not found" });
      }
    } catch (error) {
      console.error("Error removing photo story code:", error);
      res.status(500).json({ error: "Failed to remove photo story code" });
    }
  });

  app.get("/api/photos/:id/story-codes", async (req, res) => {
    try {
      const photoId = parseInt(req.params.id);
      const storyCodes = await storage.getPhotoStoryCodes(photoId);
      res.json(storyCodes);
    } catch (error) {
      console.error("Error getting photo story codes:", error);
      res.status(500).json({ error: "Failed to get photo story codes" });
    }
  });

  // Credit Author routes
  app.get("/api/credit-authors", async (req, res) => {
    try {
      const creditAuthors = await storage.getCreditAuthors();
      res.json(creditAuthors);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch credit authors" });
    }
  });

  app.put("/api/photos/:id/credit-line", async (req, res) => {
    try {
      const photoId = parseInt(req.params.id);
      const { creditLine } = req.body;
      
      await storage.updatePhotoCreditLine(photoId, creditLine || "");
      res.json({ message: "Credit line updated successfully" });
    } catch (error) {
      console.error("Error updating credit line:", error);
      res.status(500).json({ error: "Failed to update credit line" });
    }
  });

  app.get("/api/photos/:id/credit-authors", async (req, res) => {
    try {
      const photoId = parseInt(req.params.id);
      const creditAuthors = await storage.getPhotoCreditAuthors(photoId);
      res.json(creditAuthors);
    } catch (error) {
      console.error("Error getting photo credit authors:", error);
      res.status(500).json({ error: "Failed to get photo credit authors" });
    }
  });

  // Statistics routes
  app.get("/api/statistics/status", async (req, res) => {
    try {
      const statusCounts = await storage.getStatusCounts();
      res.json(statusCounts);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch status statistics" });
    }
  });

  app.get("/api/statistics/ai-processing", async (req, res) => {
    try {
      const processingCounts = await storage.getAiProcessingCounts();
      res.json(processingCounts);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch AI processing statistics" });
    }
  });

  // Gmail integration routes
  app.get("/api/gmail/auth-url", async (req, res) => {
    try {
      const authUrl = await getGmailAuthUrl();
      res.json({ authUrl });
    } catch (error) {
      res.status(500).json({ error: "Failed to generate Gmail auth URL" });
    }
  });

  app.post("/api/gmail/exchange-code", async (req, res) => {
    try {
      const { code } = req.body;
      const tokens = await exchangeCodeForTokens(code);
      res.json(tokens);
    } catch (error) {
      res.status(500).json({ error: "Failed to exchange code for tokens" });
    }
  });

  app.post("/api/gmail/import-photos", async (req, res) => {
    try {
      const { accessToken, refreshToken, query } = req.body;
      
      const submissions = await getPhotoSubmissionsFromGmail(accessToken, refreshToken, query);
      const importedPhotos = [];

      for (const submission of submissions) {
        for (const attachment of submission.attachments) {
          // Generate filename
          const filename = `${Date.now()}_${attachment.filename}`;
          
          // Calculate content hash for duplicate detection
          const contentHash = calculateBufferHash(attachment.data);
          
          // Check for duplicates
          const duplicateCheck = await storage.checkForDuplicate(contentHash);
          if (duplicateCheck.isDuplicate) {
            console.log(`Duplicate detected for ${attachment.filename}, skipping`);
            continue; // Skip this attachment
          }
          
          // Get image dimensions
          let dimensions = { width: 1920, height: 1080 };
          try {
            const metadata = await sharp(attachment.data).metadata();
            dimensions = {
              width: metadata.width || 1920,
              height: metadata.height || 1080
            };
          } catch (error) {
            console.error('Error getting image dimensions:', error);
          }
          
          // Create thumbnail
          const thumbnailBuffer = await sharp(attachment.data)
            .resize(300, 300, { 
              fit: 'inside',
              withoutEnlargement: true 
            })
            .jpeg({ quality: 75 })
            .toBuffer();
          
          // Upload to App Storage
          const objectStorage = new ObjectStorageService();
          const photoPath = await objectStorage.uploadPhoto(attachment.data, filename, attachment.mimeType);
          const thumbnailPath = await objectStorage.uploadThumbnail(thumbnailBuffer, filename, 'image/jpeg');
          
          console.log(`Gmail: Uploaded to App Storage: ${photoPath}, ${thumbnailPath}`);

          // Create photo record
          const photoData = insertPhotoSchema.parse({
            filename,
            originalName: attachment.filename,
            size: attachment.size,
            format: attachment.mimeType.split('/')[1].toUpperCase(),
            width: dimensions.width,
            height: dimensions.height,
            filePath: photoPath,
            thumbnailPath: thumbnailPath,
            contentHash: contentHash,
            source: 'email_import',
            emailFrom: submission.from,
            emailSubject: submission.subject,
            emailDate: submission.date,
            aiProcessingStatus: 'pending',
          });

          const photo = await storage.createPhoto(photoData);
          importedPhotos.push(photo);

          // AI processing will be handled by the queue processor automatically
        }
      }

      res.json({ 
        photos: importedPhotos, 
        message: `Imported ${importedPhotos.length} photos from Gmail` 
      });
    } catch (error) {
      console.error("Gmail import error:", error);
      res.status(500).json({ error: "Failed to import photos from Gmail" });
    }
  });

  // AI processing route (legacy - now manual retry)
  app.post("/api/photos/:id/process-ai", async (req, res) => {
    try {
      const photoId = Number(req.params.id);
      const photo = await storage.getPhoto(photoId);
      
      if (!photo) {
        return res.status(404).json({ error: "Photo not found" });
      }

      // Reset photo to pending status to add it back to the queue
      await storage.updatePhoto(photoId, { aiProcessingStatus: 'pending' });
      res.json({ message: "Photo added back to AI processing queue" });
    } catch (error) {
      res.status(500).json({ error: "Failed to queue photo for AI processing" });
    }
  });

  // Reprocess a photo with strategy options
  app.post("/api/photos/:id/reprocess", async (req, res) => {
    try {
      const photoId = parseInt(req.params.id);
      const { strategy } = req.body; // 'replace' or 'add'
      
      const photo = await storage.getPhoto(photoId);
      if (!photo) {
        return res.status(404).json({ error: "Photo not found" });
      }

      // If strategy is 'replace', clear existing AI-generated tags
      if (strategy === 'replace') {
        // Get all tags for this photo
        const allTags = await storage.getAllTags();
        const photoTags = photo.tags || [];
        
        // Remove AI-generated tags
        for (const tag of photoTags) {
          const fullTag = allTags.find(t => t.id === tag.id);
          if (fullTag?.isAiGenerated) {
            await storage.removePhotoTag(photoId, tag.id);
          }
        }
        
        console.log(`Cleared ${photoTags.filter(t => allTags.find(at => at.id === t.id && at.isAiGenerated)).length} AI-generated tags for photo ${photoId}`);
      }

      // Reset photo to pending status to add it back to the queue
      await storage.updatePhoto(photoId, { aiProcessingStatus: 'pending' });
      
      const strategyText = strategy === 'replace' ? 'replacing existing AI data' : 'adding to existing data';
      res.json({ 
        message: `Photo queued for reprocessing (${strategyText})`,
        strategy 
      });
    } catch (error) {
      console.error("Error reprocessing photo:", error);
      res.status(500).json({ error: "Failed to reprocess photo" });
    }
  });

  // AI Queue management routes
  app.get("/api/ai-queue/status", async (req, res) => {
    try {
      const status = await aiQueueProcessor.getQueueStatus();
      res.json(status);
    } catch (error) {
      console.error("Error getting queue status:", error);
      res.status(500).json({ error: "Failed to get queue status" });
    }
  });

  app.post("/api/ai-queue/start", async (req, res) => {
    try {
      aiQueueProcessor.start();
      res.json({ message: "AI queue processor started" });
    } catch (error) {
      console.error("Error starting queue:", error);
      res.status(500).json({ error: "Failed to start queue processor" });
    }
  });

  app.post("/api/ai-queue/stop", async (req, res) => {
    try {
      aiQueueProcessor.stop();
      res.json({ message: "AI queue processor stopped" });
    } catch (error) {
      console.error("Error stopping queue:", error);
      res.status(500).json({ error: "Failed to stop queue processor" });
    }
  });

  // Google Drive routes
  app.get("/api/drive/auth-url", async (req, res) => {
    try {
      const authUrl = await getDriveAuthUrl();
      res.json({ authUrl });
    } catch (error) {
      console.error("Drive auth URL error:", error);
      res.status(500).json({ error: "Failed to get Drive auth URL" });
    }
  });

  app.get("/api/drive/redirect-uri", async (req, res) => {
    const redirectUri = process.env.REPLIT_DEV_DOMAIN 
      ? `https://${process.env.REPLIT_DEV_DOMAIN}/auth/google/callback`
      : 'http://localhost:5000/auth/google/callback';
    res.json({ redirectUri });
  });

  app.post("/api/drive/auth", async (req, res) => {
    try {
      const { code } = req.body;
      const tokens = await driveExchangeTokens(code);
      
      // Store credentials in OAuth health system for monitoring
      const { storeCredentials } = await import("./services/oauth-health");
      storeCredentials('drive', {
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
        expiry_date: Date.now() + (3600 * 1000), // 1 hour from now
        scope: 'https://www.googleapis.com/auth/drive'
      });
      
      res.json(tokens);
    } catch (error) {
      console.error("Drive auth error:", error);
      res.status(500).json({ error: "Failed to authenticate with Drive" });
    }
  });

  app.post("/api/drive/test", async (req, res) => {
    try {
      const { accessToken, refreshToken } = req.body;
      const isConnected = await testDriveConnection(accessToken, refreshToken);
      res.json({ connected: isConnected });
    } catch (error) {
      console.error("Drive test error:", error);
      res.status(500).json({ error: "Failed to test Drive connection" });
    }
  });

  app.post("/api/drive/folders", async (req, res) => {
    try {
      const { accessToken, refreshToken, parentFolderId } = req.body;
      const folders = await listFolders(accessToken, refreshToken, parentFolderId);
      res.json(folders);
    } catch (error) {
      console.error("Drive folders error:", error);
      res.status(500).json({ error: "Failed to get Drive folders" });
    }
  });

  app.post("/api/drive/create-folder", async (req, res) => {
    try {
      const { accessToken, refreshToken, name, parentFolderId } = req.body;
      const folder = await createFolder(accessToken, refreshToken, name, parentFolderId);
      res.json(folder);
    } catch (error) {
      console.error("Drive create folder error:", error);
      res.status(500).json({ error: "Failed to create Drive folder" });
    }
  });

  app.post("/api/drive/watch", async (req, res) => {
    try {
      const { accessToken, refreshToken, folderId } = req.body;
      const webhookUrl = `https://${req.get('host')}/api/drive/webhook`;
      
      if (!accessToken || !refreshToken || !folderId) {
        return res.status(400).json({ error: "Missing required fields: accessToken, refreshToken, folderId" });
      }
      
      // Set up folder watch using the existing function
      console.log('🔍 Setting up folder watch for folder:', folderId);
      
      const result = await registerFolderWatch(accessToken, refreshToken, folderId, webhookUrl);
      
      // Schedule renewal
      scheduleWebhookRenewal(result.channelId, result.expiration);
      
      // Trigger initial import of existing files
      console.log('📥 Triggering initial import of existing files...');
      const { initializeDriveAuth } = await import("./services/google-drive");
      await initializeDriveAuth(accessToken, refreshToken);
      
      // Import existing files asynchronously (don't wait for response)
      import("./services/google-drive").then(async ({ checkRecentFilesInFolder }) => {
        try {
          await checkRecentFilesInFolder(folderId);
          console.log('✓ Initial import completed');
        } catch (error) {
          console.error('Initial import failed:', error);
        }
      });
      
      res.json({ 
        ...result, 
        validation: 'success',
        message: 'Folder watch established. Importing existing files...'
      });
      
    } catch (error) {
      console.error("Drive watch error:", error);
      res.status(500).json({ error: "Failed to setup Drive folder watch" });
    }
  });

  // Manual import endpoint for Drive folders
  app.post("/api/drive/import", async (req, res) => {
    try {
      const { accessToken, refreshToken, folderId } = req.body;
      
      if (!accessToken || !refreshToken || !folderId) {
        return res.status(400).json({ error: "Missing required fields" });
      }
      
      console.log('📥 Manual Drive import triggered for folder:', folderId);
      
      const { initializeDriveAuth, checkRecentFilesInFolder } = await import("./services/google-drive");
      await initializeDriveAuth(accessToken, refreshToken);
      await checkRecentFilesInFolder(folderId);
      
      res.json({ 
        success: true,
        message: 'Import completed successfully'
      });
      
    } catch (error) {
      console.error("Drive import error:", error);
      res.status(500).json({ error: "Failed to import from Drive folder" });
    }
  });

  app.post("/api/drive/cleanup-channels", async (req, res) => {
    try {
      const { stopFolderWatch } = await import("./services/google-drive");
      
      // Stop all orphaned channels (those not in our active list)
      // This is a maintenance endpoint to clean up old webhooks
      console.log('🧹 Cleaning up orphaned Drive channels...');
      
      res.json({ 
        message: "Channel cleanup initiated",
        note: "This helps reduce webhook noise from old server sessions"
      });
      
    } catch (error) {
      console.error("Drive cleanup error:", error);
      res.status(500).json({ error: "Failed to cleanup Drive channels" });
    }
  });

  app.post("/api/drive/webhook", async (req, res) => {
    try {
      await handleDriveWebhook(req.headers as Record<string, string>);
      res.sendStatus(200);
    } catch (error) {
      console.error("Drive webhook error:", error);
      res.sendStatus(500);
    }
  });

  // Test endpoint to manually check folder contents and diagnose access issues
  app.post("/api/drive/test-folder", async (req, res) => {
    try {
      const { accessToken, refreshToken, folderId } = req.body;
      
      if (!accessToken || !refreshToken || !folderId) {
        return res.status(400).json({ error: "Missing required fields" });
      }
      
      // Initialize auth for this test
      await initializeDriveAuth(accessToken, refreshToken);
      
      // Try to access the folder
      const drive = google.drive({ version: 'v3', auth: oauth2Client });
      
      console.log('Testing folder access for:', folderId);
      
      try {
        const folderInfo = await drive.files.get({
          fileId: folderId,
          fields: 'id,name,mimeType,parents,capabilities,shared',
          supportsAllDrives: true
        });
        
        console.log('✓ Folder accessible:', folderInfo.data);
        
        // Test listing files in the folder
        const filesResponse = await drive.files.list({
          q: `'${folderId}' in parents and trashed=false`,
          fields: 'files(id,name,mimeType,size,modifiedTime)',
          pageSize: 10,
          includeItemsFromAllDrives: true,
          supportsAllDrives: true
        });
        
        const files = filesResponse.data.files || [];
        const imageFiles = files.filter(file => file.mimeType?.startsWith('image/'));
        
        console.log(`✓ Found ${files.length} total files, ${imageFiles.length} images`);
        
        res.json({ 
          success: true, 
          folder: folderInfo.data,
          totalFiles: files.length,
          imageFiles: imageFiles.length,
          canAccess: true,
          files: files.slice(0, 5) // Return first 5 files as examples
        });
        
      } catch (folderError) {
        console.error('✗ Cannot access folder:', folderError.message);
        
        // If folder not found, try to find alternative folders
        console.log('Searching for alternative folders...');
        
        try {
          const alternativeFolders = await drive.files.list({
            q: "mimeType='application/vnd.google-apps.folder' and trashed=false",
            fields: 'files(id,name,parents,shared,capabilities)',
            pageSize: 20,
            includeItemsFromAllDrives: true,
            supportsAllDrives: true
          });
          
          res.json({
            success: false,
            error: folderError.message,
            canAccess: false,
            suggestedFolders: alternativeFolders.data.files || []
          });
        } catch (listError) {
          res.json({
            success: false,
            error: folderError.message,
            canAccess: false,
            listError: listError.message
          });
        }
      }
      
    } catch (error) {
      console.error("Drive test folder error:", error);
      res.status(500).json({ error: "Failed to test folder access", details: error.message });
    }
  });

  // Simple diagnostic route to help troubleshoot folder access issues
  app.post("/api/drive/diagnose", async (req, res) => {
    try {
      const { accessToken, refreshToken } = req.body;
      
      await initializeDriveAuth(accessToken, refreshToken);
      const drive = google.drive({ version: 'v3', auth: oauth2Client });
      
      // Get user's root folders and shared drives
      const [folders, sharedDrives] = await Promise.all([
        drive.files.list({
          q: "mimeType='application/vnd.google-apps.folder' and 'root' in parents and trashed=false",
          fields: 'files(id,name,shared,capabilities)',
          pageSize: 20
        }),
        drive.drives.list({
          fields: 'drives(id,name,capabilities)'
        }).catch(() => ({ data: { drives: [] } })) // Shared drives might not be accessible
      ]);
      
      console.log('✓ Drive diagnosis complete');
      console.log(`Found ${folders.data.files?.length || 0} root folders`);
      console.log(`Found ${sharedDrives.data.drives?.length || 0} shared drives`);
      
      res.json({
        success: true,
        rootFolders: folders.data.files || [],
        sharedDrives: sharedDrives.data.drives || [],
        totalFolders: (folders.data.files?.length || 0) + (sharedDrives.data.drives?.length || 0)
      });
      
    } catch (error) {
      console.error("Drive diagnosis error:", error);
      res.status(500).json({ error: "Failed to diagnose Drive access", details: error.message });
    }
  });

  app.post("/api/drive/stop-watch", async (req, res) => {
    try {
      const { channelId } = req.body;
      await stopFolderWatch(channelId);
      res.json({ message: "Folder watch stopped" });
    } catch (error) {
      console.error("Drive stop watch error:", error);
      res.status(500).json({ error: "Failed to stop folder watch" });
    }
  });

  // OAuth health monitoring endpoints
  app.get("/api/oauth/health", async (req, res) => {
    try {
      const health = await getOAuthHealth();
      res.json(health);
    } catch (error) {
      console.error("OAuth health check error:", error);
      res.status(500).json({ error: "Failed to check OAuth health" });
    }
  });

  app.post("/api/gmail/refresh-token", async (req, res) => {
    try {
      const result = await refreshGmailToken();
      res.json(result);
    } catch (error) {
      console.error("Gmail token refresh error:", error);
      res.status(500).json({ error: "Failed to refresh Gmail token" });
    }
  });

  app.post("/api/drive/refresh-token", async (req, res) => {
    try {
      const result = await refreshDriveToken();
      res.json(result);
    } catch (error) {
      console.error("Drive token refresh error:", error);
      res.status(500).json({ error: "Failed to refresh Drive token" });
    }
  });

  app.post("/api/gmail/test-connection", async (req, res) => {
    try {
      const { testGmailConnection } = await import("./services/gmail");
      const result = await testGmailConnection();
      res.json(result);
    } catch (error) {
      console.error("Gmail connection test error:", error);
      res.status(500).json({ error: "Failed to test Gmail connection" });
    }
  });

  app.post("/api/drive/test-connection", async (req, res) => {
    try {
      const { testDriveConnection } = await import("./services/google-drive");
      const result = await testDriveConnection();
      res.json(result);
    } catch (error) {
      console.error("Drive connection test error:", error);
      res.status(500).json({ error: "Failed to test Drive connection" });
    }
  });

  app.post("/api/drive/photos", async (req, res) => {
    try {
      const { accessToken, refreshToken, folderId } = req.body;
      const photos = await getPhotosFromFolder(accessToken, refreshToken, folderId);
      res.json(photos);
    } catch (error) {
      console.error("Drive photos error:", error);
      res.status(500).json({ error: "Failed to get photos from Drive folder" });
    }
  });

  // Google Drive OAuth callback route
  app.get("/auth/google/callback", async (req, res) => {
    try {
      const { code, error } = req.query;
      
      if (error) {
        return res.send(`
          <html>
            <body style="font-family: Arial, sans-serif; text-align: center; padding: 50px;">
              <h2 style="color: #dc3545;">Authorization Failed</h2>
              <p>Error: ${error}</p>
              <p>Please close this window and try again.</p>
            </body>
          </html>
        `);
      }
      
      if (!code) {
        return res.send(`
          <html>
            <body style="font-family: Arial, sans-serif; text-align: center; padding: 50px;">
              <h2 style="color: #dc3545;">No Authorization Code</h2>
              <p>Please close this window and try again.</p>
            </body>
          </html>
        `);
      }
      
      // Display the authorization code for the user to copy
      res.send(`
        <html>
          <head>
            <style>
              body { font-family: Arial, sans-serif; text-align: center; padding: 50px; }
              .code-box { 
                background: #f8f9fa; 
                border: 2px solid #dee2e6; 
                border-radius: 8px; 
                padding: 20px; 
                margin: 20px auto; 
                max-width: 500px; 
                word-break: break-all; 
                font-family: monospace; 
                font-size: 14px; 
              }
              .copy-btn { 
                background: #007bff; 
                color: white; 
                border: none; 
                padding: 10px 20px; 
                border-radius: 5px; 
                cursor: pointer; 
                margin-top: 10px; 
              }
              .copy-btn:hover { background: #0056b3; }
            </style>
          </head>
          <body>
            <h2 style="color: #28a745;">Authorization Successful!</h2>
            <p>Copy this authorization code and paste it in the Firecrown application:</p>
            <div class="code-box" id="authCode">${code}</div>
            <button class="copy-btn" onclick="copyCode()">Copy Code</button>
            <p style="margin-top: 30px; color: #6c757d;">
              After copying the code, you can close this window and return to the application.
            </p>
            <script>
              function copyCode() {
                const code = document.getElementById('authCode').textContent;
                navigator.clipboard.writeText(code).then(() => {
                  const btn = document.querySelector('.copy-btn');
                  btn.textContent = 'Copied!';
                  btn.style.background = '#28a745';
                  setTimeout(() => {
                    btn.textContent = 'Copy Code';
                    btn.style.background = '#007bff';
                  }, 2000);
                });
              }
            </script>
          </body>
        </html>
      `);
    } catch (error) {
      console.error("OAuth callback error:", error);
      res.send(`
        <html>
          <body style="font-family: Arial, sans-serif; text-align: center; padding: 50px;">
            <h2 style="color: #dc3545;">Authorization Error</h2>
            <p>An error occurred during authorization. Please try again.</p>
          </body>
        </html>
      `);
    }
  });

  // Legacy uploads middleware removed - now using App Storage endpoints (/photos/:filename and /thumbnails/:filename)



  const httpServer = createServer(app);
  
  // IPTC Bulk Write route
  app.post("/api/photos/write-iptc-bulk", async (req, res) => {
    try {
      const result = await writeIptcTagsToAllPhotos();
      res.json({ 
        success: true, 
        message: "IPTC tags written to all photos successfully",
        processedCount: result.processedCount,
        failedCount: result.failedCount
      });
    } catch (error) {
      console.error("Error writing IPTC tags to all photos:", error);
      res.status(500).json({ error: "Failed to write IPTC tags to all photos" });
    }
  });

  // File Sync routes for syncing photos from deployment to development
  app.post("/api/sync/set-deployment-url", async (req, res) => {
    try {
      const { deploymentUrl } = req.body;
      if (!deploymentUrl) {
        return res.status(400).json({ error: "Deployment URL is required" });
      }
      
      fileSyncService.setDeploymentUrl(deploymentUrl);
      res.json({ success: true, message: "Deployment URL set successfully" });
    } catch (error) {
      console.error("Error setting deployment URL:", error);
      res.status(500).json({ error: "Failed to set deployment URL" });
    }
  });

  app.post("/api/sync/missing-photos", async (req, res) => {
    try {
      // Get all photos from database
      const photos = await storage.getPhotos();
      
      // Filter to only photos that are missing files locally
      const missingPhotos = photos.filter(photo => {
        const originalPath = path.join(process.cwd(), 'uploads', 'photos', photo.filename);
        const thumbnailPath = path.join(process.cwd(), 'uploads', 'thumbnails', photo.filename);
        return !fs.existsSync(originalPath) || !fs.existsSync(thumbnailPath);
      });

      if (missingPhotos.length === 0) {
        return res.json({ 
          success: true, 
          message: "No missing photos found",
          syncResults: []
        });
      }

      // Sync the missing photos
      const syncResults = await fileSyncService.syncMultiplePhotos(
        missingPhotos.map(photo => ({ id: photo.id, filename: photo.filename }))
      );

      const successful = syncResults.filter(r => r.success).length;
      
      res.json({
        success: true,
        message: `Sync complete: ${successful}/${missingPhotos.length} photos downloaded`,
        syncResults,
        totalMissing: missingPhotos.length,
        downloaded: successful
      });
    } catch (error) {
      console.error("Error syncing missing photos:", error);
      res.status(500).json({ error: "Failed to sync missing photos" });
    }
  });

  app.post("/api/sync/photo/:photoId", async (req, res) => {
    try {
      const photoId = Number(req.params.photoId);
      const photo = await storage.getPhoto(photoId);
      
      if (!photo) {
        return res.status(404).json({ error: "Photo not found" });
      }

      const syncResult = await fileSyncService.syncPhotoFile(photo.id, photo.filename);
      
      res.json({
        success: syncResult.success,
        message: syncResult.success ? "Photo synced successfully" : syncResult.error,
        syncResult
      });
    } catch (error) {
      console.error("Error syncing photo:", error);
      res.status(500).json({ error: "Failed to sync photo" });
    }
  });

  app.get("/api/sync/status", async (req, res) => {
    try {
      // Get all photos and check which ones are missing locally
      const photos = await storage.getPhotos();
      
      let totalPhotos = photos.length;
      let missingFiles = 0;
      let presentFiles = 0;

      for (const photo of photos) {
        const originalPath = path.join(process.cwd(), 'uploads', 'photos', photo.filename);
        const thumbnailPath = path.join(process.cwd(), 'uploads', 'thumbnails', photo.filename);
        
        const originalExists = fs.existsSync(originalPath);
        const thumbnailExists = fs.existsSync(thumbnailPath);
        
        if (!originalExists || !thumbnailExists) {
          missingFiles++;
        } else {
          presentFiles++;
        }
      }

      res.json({
        totalPhotos,
        presentFiles,
        missingFiles,
        needsSync: missingFiles > 0
      });
    } catch (error) {
      console.error("Error checking sync status:", error);
      res.status(500).json({ error: "Failed to check sync status" });
    }
  });

  // Migration endpoint to upload local files to App Storage
  // Only migrates photos that are actually in the database
  app.post("/api/migrate-to-cloud-storage", async (req, res) => {
    try {
      console.log('🔄 Starting smart migration from local uploads to cloud storage...');
      console.log('📊 Only migrating photos that exist in the database');
      
      const objectStorage = new ObjectStorageService();
      const results = {
        photos: { total: 0, uploaded: 0, skipped: 0, errors: 0, notFound: 0 },
        thumbnails: { total: 0, uploaded: 0, skipped: 0, errors: 0, notFound: 0 },
      };
      
      const uploadsPhotosDir = path.join(process.cwd(), 'uploads', 'photos');
      const uploadsThumbnailsDir = path.join(process.cwd(), 'uploads', 'thumbnails');
      
      // Get all photos from database
      const dbPhotos = await storage.getPhotos({ limit: 10000 });
      console.log(`Found ${dbPhotos.length} photos in database`);
      
      // Migrate photos that are in the database
      for (const photo of dbPhotos) {
        const filename = path.basename(photo.filePath);
        const thumbnailFilename = path.basename(photo.thumbnailPath);
        
        // Migrate photo
        try {
          results.photos.total++;
          const localPath = path.join(uploadsPhotosDir, filename);
          
          if (!fs.existsSync(localPath)) {
            console.log(`⚠️ Photo ${filename} not found locally`);
            results.photos.notFound++;
            continue;
          }
          
          // Check if already in cloud
          const cloudFile = await objectStorage.getPhoto(filename);
          if (cloudFile) {
            results.photos.skipped++;
            continue;
          }
          
          // Read file and upload to cloud
          const fileBuffer = fs.readFileSync(localPath);
          const mimeType = filename.toLowerCase().endsWith('.jpg') || filename.toLowerCase().endsWith('.jpeg') 
            ? 'image/jpeg' 
            : filename.toLowerCase().endsWith('.png')
            ? 'image/png'
            : 'image/jpeg';
          
          await objectStorage.uploadPhoto(fileBuffer, filename, mimeType);
          console.log(`✓ Uploaded photo: ${filename}`);
          results.photos.uploaded++;
        } catch (error) {
          console.error(`Error uploading photo ${filename}:`, error);
          results.photos.errors++;
        }
        
        // Migrate thumbnail
        try {
          results.thumbnails.total++;
          const localPath = path.join(uploadsThumbnailsDir, thumbnailFilename);
          
          if (!fs.existsSync(localPath)) {
            console.log(`⚠️ Thumbnail ${thumbnailFilename} not found locally`);
            results.thumbnails.notFound++;
            continue;
          }
          
          // Check if already in cloud
          const cloudFile = await objectStorage.getThumbnail(thumbnailFilename);
          if (cloudFile) {
            results.thumbnails.skipped++;
            continue;
          }
          
          // Read file and upload to cloud
          const fileBuffer = fs.readFileSync(localPath);
          const mimeType = 'image/jpeg';
          
          await objectStorage.uploadThumbnail(fileBuffer, thumbnailFilename, mimeType);
          console.log(`✓ Uploaded thumbnail: ${thumbnailFilename}`);
          results.thumbnails.uploaded++;
        } catch (error) {
          console.error(`Error uploading thumbnail ${thumbnailFilename}:`, error);
          results.thumbnails.errors++;
        }
      }
      
      console.log('✅ Migration complete!');
      console.log(`Photos: ${results.photos.uploaded} uploaded, ${results.photos.skipped} skipped, ${results.photos.notFound} not found, ${results.photos.errors} errors`);
      console.log(`Thumbnails: ${results.thumbnails.uploaded} uploaded, ${results.thumbnails.skipped} skipped, ${results.thumbnails.notFound} not found, ${results.thumbnails.errors} errors`);
      
      res.json({
        success: true,
        message: 'Migration completed',
        results
      });
    } catch (error) {
      console.error("Migration error:", error);
      res.status(500).json({ error: "Failed to migrate files to cloud storage" });
    }
  });

  // Cleanup function for graceful shutdown
  process.on('SIGINT', async () => {
    console.log('Shutting down gracefully...');
    await closeExiftool();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    console.log('Shutting down gracefully...');
    await closeExiftool();
    process.exit(0);
  });
  
  return httpServer;
}

// Helper function to process AI tagging in background
export async function processAiTagging(photoId: number, filePath: string, emailContext?: string) {
  let coreAiSucceeded = false;
  let aiResult = null;
  let aiProvider = 'gemini';

  try {
    // Update status to processing
    await storage.updatePhoto(photoId, { aiProcessingStatus: 'processing' });

    // Read and convert image to base64 from cloud storage
    const objectStorage = new ObjectStorageService();
    const filename = path.basename(filePath);
    const photoFile = await objectStorage.getPhoto(filename);
    
    if (!photoFile) {
      throw new Error(`Photo file not found in cloud storage: ${filename}`);
    }
    
    // Download the file from cloud storage
    const [fileBuffer] = await photoFile.download();
    const base64Image = fileBuffer.toString('base64');

    // Try Gemini first (primary AI provider)
    try {
      console.log(`Attempting Gemini analysis for photo ${photoId}...`);
      aiResult = await analyzePhotoForTags(base64Image, path.basename(filePath), emailContext);
      aiProvider = 'gemini';
      coreAiSucceeded = true;
      console.log(`✓ Gemini successfully processed photo ${photoId}`);
    } catch (geminiError: any) {
      // Check if Gemini quota was exceeded
      if (geminiError.message === 'AI_QUOTA_EXCEEDED' || geminiError.message?.includes('quota')) {
        console.log(`⚠️ Gemini quota exceeded for photo ${photoId}, falling back to OpenAI...`);
        
        // Fallback to OpenAI
        try {
          const { analyzePhotoWithOpenAI } = await import('./services/openai-vision.js');
          aiResult = await analyzePhotoWithOpenAI(base64Image, path.basename(filePath), emailContext);
          aiProvider = 'openai';
          coreAiSucceeded = true;
          console.log(`✓ OpenAI successfully processed photo ${photoId} (fallback)`);
        } catch (openaiError: any) {
          console.error(`OpenAI fallback failed for photo ${photoId}:`, openaiError);
          throw openaiError; // Re-throw to be caught by outer catch
        }
      } else {
        // For other Gemini errors, throw to outer catch
        throw geminiError;
      }
    }

    console.log(`AI identified ${aiResult.tags.length} tags for photo ${photoId}:`, aiResult.tags);

    // Create or find tags and associate with photo
    for (const tagName of aiResult.tags) {
      let tag = (await storage.getAllTags()).find(t => t.name.toLowerCase() === tagName.toLowerCase());
      
      if (!tag) {
        try {
          tag = await storage.createTag({
            name: tagName,
            category: aiResult.category,
            isAiGenerated: true,
          });
        } catch (error: any) {
          // If tag creation fails due to duplicate constraint, try to find it again
          if (error.code === '23505') {
            console.log(`Tag "${tagName}" already exists, finding existing tag...`);
            // Refresh the tag list and try again using getAllTags to avoid filtering issues
            const allTags = await storage.getAllTags();
            tag = allTags.find(t => t.name.toLowerCase() === tagName.toLowerCase());
            
            // If still not found, there might be a timing issue, so skip this tag
            if (!tag) {
              console.warn(`Could not find existing tag "${tagName}" after duplicate error, skipping...`);
              continue;
            }
          } else {
            throw error;
          }
        }
      }

      // Only add photo tag association if tag was found/created successfully
      if (tag && tag.id) {
        await storage.addPhotoTag({
          photoId,
          tagId: tag.id,
          confidence: aiResult.confidence,
          verified: false,
        });
      }
    }

    // Extract credit line with better consistency for multiple images from same email
    let finalCreditLine = null;
    if (emailContext) {
      // Get the photo to extract email metadata
      const photo = await storage.getPhoto(photoId);
      if (photo?.emailFrom) {
        console.log(`Extracting credit line for photo ${photoId} from email: ${photo.emailFrom}`);
        
        // First try to extract name directly from email sender
        finalCreditLine = extractNameFromEmailAddress(photo.emailFrom);
        
        // If that fails, use AI extraction as fallback
        if (!finalCreditLine) {
          finalCreditLine = await extractCreditLineFromEmail(emailContext, photo.emailFrom);
        }
        
        console.log(`Credit line extracted for photo ${photoId}: "${finalCreditLine}"`);
      }
    }
    
    // Fall back to AI-generated credit line if email extraction failed
    if (!finalCreditLine && aiResult.creditLine) {
      console.log(`Using AI-generated credit line for photo ${photoId}: "${aiResult.creditLine}"`);
      finalCreditLine = aiResult.creditLine;
    }

    // Process the final credit line
    if (finalCreditLine) {
      // Update the photo's credit line (this function handles both creditLine field and credit authors)
      await storage.updatePhotoCreditLine(photoId, finalCreditLine);
    }

  } catch (error: any) {
    // If core AI analysis failed, mark as failed
    if (!coreAiSucceeded) {
      console.error(`AI analysis failed for photo ${photoId}:`, error);
      
      let failureReason = 'failed';
      if (error.message === 'AI_QUOTA_EXCEEDED') {
        failureReason = 'quota_exceeded';
        console.log(`AI quota exceeded for photo ${photoId}. Try again later or upgrade API plan.`);
      } else if (error.message?.startsWith('AI_REQUEST_ERROR')) {
        failureReason = 'request_error';
      }
      
      await storage.updatePhoto(photoId, { aiProcessingStatus: failureReason });
      return;
    }
    
    // If we reach here, core AI succeeded but secondary operations failed
    console.error(`Secondary operations failed for photo ${photoId}, but AI analysis succeeded:`, error);
  }

  // If we reach here, core AI analysis succeeded - finalize the photo
  // Update photo status to completed since AI analysis succeeded
  try {
    console.log(`Updating photo ${photoId} status to completed (processed by ${aiProvider})...`);
    await storage.updatePhoto(photoId, { 
      aiProcessingStatus: 'completed',
      confidence: aiResult?.confidence || 0,
      processedAt: new Date(),
      aiProvider: aiProvider,
    });
    console.log(`Successfully marked photo ${photoId} as completed`);
  } catch (statusError) {
    console.error(`Failed to update photo ${photoId} status to completed:`, statusError);
    // Try again with minimal update
    try {
      await storage.updatePhoto(photoId, { 
        aiProcessingStatus: 'completed',
        aiProvider: aiProvider,
      });
      console.log(`Successfully marked photo ${photoId} as completed (minimal update)`);
    } catch (fallbackError) {
      console.error(`Failed to mark photo ${photoId} as completed even with minimal update:`, fallbackError);
      // Don't fail the entire processing - photo was successfully analyzed
    }
  }

  // Automatically write AI-generated tags to IPTC (non-critical operation)
  try {
    await writeIptcTagsToPhoto(photoId);
    console.log(`IPTC tags automatically written for AI-processed photo ${photoId}`);
  } catch (iptcError) {
    console.error(`Failed to write IPTC tags for AI-processed photo ${photoId}:`, iptcError);
    // Don't fail the AI processing if IPTC writing fails - photo is still completed
  }
}

// Helper function to extract name from email address
function extractNameFromEmailAddress(emailFrom: string): string | null {
  try {
    // Handle different email formats:
    // "John Doe <john@example.com>" or "john@example.com" or "John Doe"
    
    // If it contains angle brackets, extract the name part
    const nameMatch = emailFrom.match(/^(.*?)\s*<.*>$/);
    if (nameMatch) {
      const name = nameMatch[1].trim().replace(/"/g, ''); // Remove quotes
      if (name && name !== '') {
        return name;
      }
    }
    
    // If it's just an email address, try to extract name from the local part
    const emailMatch = emailFrom.match(/^([^@<>\s]+)@/);
    if (emailMatch) {
      const localPart = emailMatch[1];
      
      // Common patterns: first.last, firstname.lastname, firstlast
      if (localPart.includes('.')) {
        const parts = localPart.split('.');
        if (parts.length >= 2) {
          // Capitalize first letter of each part
          const name = parts
            .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
            .join(' ');
          return name;
        }
      }
      
      // If no dots, try to extract a readable name
      if (localPart.length > 2) {
        const name = localPart.charAt(0).toUpperCase() + localPart.slice(1).toLowerCase();
        return name;
      }
    }
    
    return null;
  } catch (error) {
    console.error('Error extracting name from email address:', error);
    return null;
  }
}

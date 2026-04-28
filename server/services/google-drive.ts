import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import sharp from 'sharp';
import exifr from 'exifr';
import { storage } from '../storage';
import { insertPhotoSchema } from '@shared/schema';
import { ObjectStorageService } from '../objectStorage';
import { calculateBufferHash } from './hash-service';

// Determine the correct redirect URI based on environment
const getRedirectUri = () => {
  if (process.env.REPLIT_DEV_DOMAIN) {
    return `https://${process.env.REPLIT_DEV_DOMAIN}/auth/google/callback`;
  }
  return process.env.GOOGLE_DRIVE_REDIRECT_URI || 'http://localhost:5000/auth/google/callback';
};

const oauth2Client = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  getRedirectUri()
);

const SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.metadata.readonly'
];

export interface DrivePhotoImport {
  fileId: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdTime: Date;
  modifiedTime: Date;
}

// Store active webhook channels with persistent storage
const activeChannels = new Map<string, {
  resourceId: string;
  expiration: string;
  folderId: string;
  accessToken: string;
  refreshToken: string;
}>();

// Persistent storage for channels (survives server restarts)
const CHANNELS_FILE = './drive-channels.json';

function saveChannelsToFile() {
  try {
    const channelsData = Array.from(activeChannels.entries());
    fs.writeFileSync(CHANNELS_FILE, JSON.stringify(channelsData, null, 2));
  } catch (error) {
    console.error('Failed to save channels to file:', error);
  }
}

function loadChannelsFromFile() {
  try {
    if (fs.existsSync(CHANNELS_FILE)) {
      const data = fs.readFileSync(CHANNELS_FILE, 'utf8');
      const channelsData = JSON.parse(data);
      for (const [channelId, channelInfo] of channelsData) {
        activeChannels.set(channelId, channelInfo);
      }
      console.log(`Loaded ${activeChannels.size} existing Drive channels from storage`);
    }
  } catch (error) {
    console.error('Failed to load channels from file:', error);
  }
}

// Load existing channels on startup
loadChannelsFromFile();

// Clean up expired channels on startup
async function cleanupExpiredChannels() {
  const now = Date.now();
  const expiredChannels = [];
  
  for (const [channelId, channelInfo] of activeChannels.entries()) {
    try {
      const expirationTime = parseInt(channelInfo.expiration);
      if (expirationTime < now) {
        expiredChannels.push(channelId);
      }
    } catch (error) {
      console.log(`Invalid expiration time for channel ${channelId}, marking for cleanup`);
      expiredChannels.push(channelId);
    }
  }
  
  for (const channelId of expiredChannels) {
    activeChannels.delete(channelId);
    console.log(`Removed expired channel: ${channelId}`);
  }
  
  if (expiredChannels.length > 0) {
    saveChannelsToFile();
    console.log(`Cleaned up ${expiredChannels.length} expired channels`);
  }
}

// Run cleanup on startup
cleanupExpiredChannels();

let lastPageToken: string | null = null;

export async function initializeDriveAuth(accessToken: string, refreshToken: string) {
  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
}

export async function getDriveAuthUrl(): Promise<string> {
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent'
  });
}

export async function exchangeCodeForTokens(code: string): Promise<{ accessToken: string; refreshToken: string }> {
  const { tokens } = await oauth2Client.getToken(code);
  return {
    accessToken: tokens.access_token!,
    refreshToken: tokens.refresh_token!
  };
}

export async function testDriveConnection(accessToken?: string, refreshToken?: string): Promise<{ connected: boolean; error?: string; userEmail?: string }> {
  try {
    if (accessToken && refreshToken) {
      await initializeDriveAuth(accessToken, refreshToken);
    }
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    
    const aboutResponse = await drive.about.get({ fields: 'user' });
    return {
      connected: true,
      userEmail: aboutResponse.data.user?.emailAddress || undefined
    };
  } catch (error) {
    console.error('Drive connection test failed:', error);
    return {
      connected: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

export async function createFolder(accessToken: string, refreshToken: string, name: string, parentFolderId?: string): Promise<{ id: string; name: string }> {
  await initializeDriveAuth(accessToken, refreshToken);
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  
  try {
    const response = await drive.files.create({
      requestBody: {
        name: name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: parentFolderId ? [parentFolderId] : ['root']
      }
    });
    
    return {
      id: response.data.id!,
      name: response.data.name!
    };
  } catch (error) {
    console.error('Error creating folder:', error);
    throw error;
  }
}

export async function listFolders(accessToken: string, refreshToken: string, parentFolderId?: string): Promise<Array<{ id: string; name: string; parentId?: string; isBackupFolder?: boolean; isShared?: boolean }>> {
  await initializeDriveAuth(accessToken, refreshToken);
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  
  try {
    let allFolders: any[] = [];

    if (!parentFolderId) {
      // First, get folders from user's personal drive
      const personalQuery = "mimeType='application/vnd.google-apps.folder' and trashed=false and 'root' in parents";
      const personalResponse = await drive.files.list({
        q: personalQuery,
        fields: 'files(id, name, parents, shared, driveId)',
        pageSize: 1000,
        orderBy: 'name',
        includeItemsFromAllDrives: false,
        supportsAllDrives: false
      });
      
      if (personalResponse.data.files) {
        allFolders.push(...personalResponse.data.files);
      }

      // Then, get shared drives (top-level shared drives)
      const sharedDrivesResponse = await drive.drives.list({
        pageSize: 100,
        fields: 'drives(id, name)'
      });
      
      if (sharedDrivesResponse.data.drives) {
        // Add shared drives as folders
        const sharedDrives = sharedDrivesResponse.data.drives.map(drive => ({
          id: drive.id!,
          name: drive.name!,
          parents: undefined,
          shared: true,
          driveId: drive.id
        }));
        allFolders.push(...sharedDrives);
      }
    } else {
      // For subfolders, search within the specific parent
      const query = `mimeType='application/vnd.google-apps.folder' and trashed=false and '${parentFolderId}' in parents`;
      const response = await drive.files.list({
        q: query,
        fields: 'files(id, name, parents, shared, driveId)',
        pageSize: 1000,
        orderBy: 'name',
        includeItemsFromAllDrives: true,
        supportsAllDrives: true
      });
      
      if (response.data.files) {
        allFolders = response.data.files;
      }
    }
    
    const backupFolderNames = ['Dropbox', 'OneDrive', 'Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music'];
    
    return allFolders.map(file => ({
      id: file.id!,
      name: file.name!,
      parentId: file.parents?.[0],
      isBackupFolder: backupFolderNames.some(backup => file.name?.includes(backup)),
      isShared: file.shared || !!file.driveId
    }));
  } catch (error) {
    console.error('Error listing folders:', error);
    throw error;
  }
}

export async function registerFolderWatch(
  accessToken: string, 
  refreshToken: string, 
  folderId: string,
  webhookUrl: string
): Promise<{ channelId: string; expiration: string }> {
  await initializeDriveAuth(accessToken, refreshToken);
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  
  try {
    // Get initial page token
    const startTokenResponse = await drive.changes.getStartPageToken();
    lastPageToken = startTokenResponse.data.startPageToken!;
    
    const channelId = generateUniqueId();
    
    const response = await drive.changes.watch({
      pageToken: lastPageToken,
      requestBody: {
        id: channelId,
        type: 'web_hook',
        address: webhookUrl,
        token: folderId // Use folder ID as token to identify which folder this is for
      }
    });
    
    // Store channel info for later management
    activeChannels.set(channelId, {
      resourceId: response.data.resourceId!,
      expiration: response.data.expiration!,
      folderId,
      accessToken,
      refreshToken
    });
    
    // Persist to file
    saveChannelsToFile();
    
    console.log('Drive folder watch registered:', {
      channelId,
      folderId,
      expiration: new Date(parseInt(response.data.expiration!))
    });
    
    return {
      channelId,
      expiration: response.data.expiration!
    };
  } catch (error) {
    console.error('Error registering folder watch:', error);
    throw error;
  }
}

export async function stopFolderWatch(channelId: string): Promise<void> {
  const channelInfo = activeChannels.get(channelId);
  if (!channelInfo) {
    throw new Error('Channel not found');
  }
  
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  
  try {
    await drive.channels.stop({
      requestBody: {
        id: channelId,
        resourceId: channelInfo.resourceId
      }
    });
    
    activeChannels.delete(channelId);
    console.log('Drive folder watch stopped:', channelId);
  } catch (error) {
    console.error('Error stopping folder watch:', error);
    throw error;
  }
}

export async function handleDriveWebhook(headers: Record<string, string>): Promise<void> {
  console.log('=== DRIVE WEBHOOK RECEIVED ===');
  console.log('Headers:', headers);
  
  const channelId = headers['x-goog-channel-id'];
  const resourceState = headers['x-goog-resource-state'];
  const channelToken = headers['x-goog-channel-token']; // This is our folder ID
  
  if (resourceState === 'sync') {
    console.log('Drive webhook sync message received');
    return;
  }
  
  if (!channelToken || !channelId) {
    console.error('No folder ID or channel ID in webhook headers');
    return;
  }
  
  console.log('Drive change notification received:', { channelId, resourceState, folderId: channelToken });
  
  // Get stored credentials for this channel
  const channelInfo = activeChannels.get(channelId);
  if (!channelInfo) {
    // Check if this is an old channel that should be cleaned up
    const availableChannels = Array.from(activeChannels.keys());
    console.log(`⚠️ ORPHANED WEBHOOK DETECTED`);
    console.log(`   Channel ID: ${channelId}`);
    console.log(`   Target Folder: ${channelToken}`);
    console.log(`   Available Channels: ${availableChannels.length > 0 ? availableChannels.join(', ') : 'None'}`);
    console.log(`   📋 CAUSE: Server restart cleared channel storage, but Google is still sending webhooks`);
    console.log(`   🔧 SOLUTION: Re-authenticate with Google Drive to establish new channel`);
    console.log(`=== WEBHOOK PROCESSING COMPLETE (ORPHANED) ===`);
    return; // Silently ignore orphaned webhooks
  }
  
  console.log('Found channel info, re-authenticating...');
  console.log('Stored credentials preview:', {
    hasAccessToken: !!channelInfo.accessToken,
    hasRefreshToken: !!channelInfo.refreshToken,
    folderId: channelInfo.folderId
  });
  
  try {
    // Re-authenticate for this request
    await initializeDriveAuth(channelInfo.accessToken, channelInfo.refreshToken);
    console.log('Authentication successful, processing changes...');
    
    // Fetch and process the actual changes
    await processLatestChanges(channelToken);
  } catch (error) {
    console.error('Error in webhook processing:', error);
    console.error('Error details:', error.message);
    if (error.response) {
      console.error('Error response:', error.response.data);
    }
  }
  
  console.log('=== WEBHOOK PROCESSING COMPLETE ===');
}

async function processLatestChanges(folderId: string): Promise<void> {
  try {
    console.log('Processing changes for folder:', folderId);
    
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    
    // First try the Changes API approach
    if (!lastPageToken) {
      const startTokenResponse = await drive.changes.getStartPageToken();
      lastPageToken = startTokenResponse.data.startPageToken!;
      console.log('Got initial page token:', lastPageToken);
    }
    
    const response = await drive.changes.list({
      pageToken: lastPageToken,
      includeRemoved: false,
      pageSize: 100,
      fields: 'changes(fileId,file(id,name,mimeType,size,createdTime,modifiedTime,parents)),nextPageToken'
    });
    
    const changes = response.data.changes || [];
    console.log(`Found ${changes.length} changes`);
    
    // Filter changes for our target folder and image files
    const photoChanges = await filterPhotoChanges(changes, folderId);
    console.log(`Found ${photoChanges.length} photo changes for target folder`);
    
    // Always check recent files directly since Changes API might miss files
    console.log('Checking recent files directly in folder...');
    await checkRecentFilesInFolder(folderId);
    
    for (const change of photoChanges) {
      if (change.file) {
        console.log('Processing photo:', change.file.name);
        await processNewPhoto(change.file);
      }
    }
    
    // Update page token for next request
    if (response.data.nextPageToken) {
      lastPageToken = response.data.nextPageToken;
      console.log('Updated page token:', lastPageToken);
    }
    
  } catch (error) {
    console.error('Error processing Drive changes:', error);
    console.error('Error details:', error.message);
    if (error.response) {
      console.error('API Error response:', error.response.data);
    }
  }
}

export async function checkRecentFilesInFolder(folderId: string): Promise<void> {
  console.log('=== STARTING FOLDER CHECK ===');
  console.log('Folder ID:', folderId);
  console.log('OAuth2 client credentials set:', !!oauth2Client.credentials);
  
  try {
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    
    // First, try to get folder info to make sure we can access it
    console.log('Step 1: Getting folder info...');
    try {
      const folderInfo = await drive.files.get({
        fileId: folderId,
        fields: 'id,name,mimeType,capabilities,driveId',
        supportsAllDrives: true
      });
      console.log('✓ Folder accessible:', folderInfo.data);
    } catch (folderError) {
      console.error('✗ FOLDER ACCESS FAILED');
      console.error('Folder ID:', folderId);
      console.error('Error:', folderError.message);
      
      if (folderError.status === 404) {
        console.error('');
        console.error('⚠️  DIAGNOSIS: Folder not found (404 error)');
        console.error('   This means the folder:');
        console.error('   1. Was deleted or moved');
        console.error('   2. Has changed permissions'); 
        console.error('   3. Is not accessible with current credentials');
        console.error('');
        console.error('🔧 SOLUTION: Re-establish Google Drive connection with a new folder');
        console.error('   Go to the Drive Setup modal and authenticate with a new accessible folder');
        console.error('');
        
        // Mark this folder as problematic to reduce webhook noise
        console.log('⚠️ Removing channel to prevent repeated failures');
        
        // Remove the channel that's monitoring a deleted folder
        const channelToRemove = Array.from(activeChannels.entries()).find(([_, channelInfo]) => 
          channelInfo.folderId === folderId
        );
        if (channelToRemove) {
          activeChannels.delete(channelToRemove[0]);
          saveChannelsToFile();
          console.log(`🧹 Removed channel ${channelToRemove[0]} for deleted folder`);
        }
        
      } else if (folderError.status === 403) {
        console.error('⚠️ DIAGNOSIS: Access denied (403 error)');
        console.error('   🔧 SOLUTION: Check folder permissions or refresh credentials');
      }
      
      return; // Stop processing this folder
    }
    
    // Get all files in the folder using pagination to handle large folders
    console.log('Step 2: Listing all files in folder (with pagination)...');
    try {
      const allFiles: any[] = [];
      let pageToken: string | undefined = undefined;
      let pageCount = 0;
      
      // Loop through all pages of results
      do {
        pageCount++;
        const allFilesResponse = await drive.files.list({
          q: `'${folderId}' in parents and trashed=false`,
          fields: 'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,parents,driveId)',
          pageSize: 100,
          pageToken: pageToken,
          includeItemsFromAllDrives: true,
          supportsAllDrives: true,
          corpora: 'allDrives'
        });
        
        const pageFiles = allFilesResponse.data.files || [];
        allFiles.push(...pageFiles);
        pageToken = allFilesResponse.data.nextPageToken || undefined;
        
        console.log(`  Page ${pageCount}: Found ${pageFiles.length} files (total so far: ${allFiles.length})`);
      } while (pageToken);
      
      console.log(`✓ Found ${allFiles.length} total files in folder (${pageCount} page(s))`);
      
      if (allFiles.length > 0) {
        console.log('Files in folder:');
        allFiles.forEach((file, index) => {
          console.log(`${index + 1}. ${file.name} (${file.mimeType}) - Modified: ${file.modifiedTime}`);
        });
      }
      
      if (allFiles.length === 0) {
        console.log('⚠️ No files found in folder. Possible reasons:');
        console.log('   1. The folder is empty');
        console.log('   2. Access permissions are insufficient');
        console.log('   3. The folder ID is incorrect');
        console.log('   4. Files are in a shared drive that requires special access');
        
        // Try alternative query approaches
        console.log('Step 3: Trying alternative queries...');
        
        // Try without the "in parents" query
        const altResponse = await drive.files.list({
          q: `trashed=false`,
          fields: 'files(id,name,mimeType,parents)',
          pageSize: 5
        });
        console.log('Alternative query found', altResponse.data.files?.length || 0, 'files total');
        
        return;
      }
      
      // Look for image files specifically
      const imageFiles = allFiles.filter(file => 
        file.mimeType && file.mimeType.startsWith('image/')
      );
      
      console.log(`Step 3: Found ${imageFiles.length} image files`);
      
      if (imageFiles.length === 0) {
        console.log('⚠️ No image files found. Available file types:');
        const mimeTypes = [...new Set(allFiles.map(f => f.mimeType))];
        mimeTypes.forEach(type => console.log(`   - ${type}`));
        return;
      }
      
      // Process ALL image files
      console.log('Step 4: Processing image files...');
      for (const file of imageFiles) {
        console.log(`Processing: ${file.name} (${file.mimeType})`);
        
        // Check if we already have this file in our database
        const existingPhotos = await storage.getPhotos();
        const alreadyExists = existingPhotos.some(photo => 
          photo.originalName === file.name && photo.source === 'drive_import'
        );
        
        if (!alreadyExists) {
          console.log('→ New file detected, processing:', file.name);
          await processNewPhoto(file);
        } else {
          console.log('→ File already exists in database:', file.name);
        }
      }
      
    } catch (listError) {
      console.error('✗ Error listing files:', listError);
      console.error('List error details:', listError.response?.data || listError.message);
    }
    
  } catch (error) {
    console.error('✗ Fatal error in folder check:', error);
    console.error('Full error details:', error.response?.data || error.message);
    console.error('Error stack:', error.stack);
  }
  
  console.log('=== FOLDER CHECK COMPLETE ===');
}

async function filterPhotoChanges(changes: any[], targetFolderId: string): Promise<any[]> {
  const photoChanges = [];
  
  console.log('Filtering changes for target folder:', targetFolderId);
  
  for (const change of changes) {
    if (!change.file) {
      console.log('Change has no file, skipping');
      continue;
    }
    
    const file = change.file;
    console.log('Checking file:', file.name, 'mimeType:', file.mimeType, 'parents:', file.parents);
    
    // Check if it's an image file
    if (!file.mimeType?.startsWith('image/')) {
      console.log('Not an image file, skipping:', file.name);
      continue;
    }
    
    // Check if file is in target folder
    if (file.parents && file.parents.includes(targetFolderId)) {
      console.log('Image file in target folder found:', file.name);
      photoChanges.push(change);
    } else {
      console.log('Image file not in target folder:', file.name, 'parents:', file.parents);
    }
  }
  
  return photoChanges;
}

async function processNewPhoto(file: any): Promise<void> {
  try {
    console.log('Processing new photo from Drive:', file.name);
    
    // Download the file as buffer
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    const response = await drive.files.get({
      fileId: file.id,
      alt: 'media',
      supportsAllDrives: true
    }, { responseType: 'arraybuffer' });
    
    const fileBuffer = Buffer.from(response.data as ArrayBuffer);
    const filename = `${Date.now()}_${file.name}`;
    
    // Calculate content hash for duplicate detection
    const contentHash = calculateBufferHash(fileBuffer);
    
    // Check for duplicates
    const duplicateCheck = await storage.checkForDuplicate(contentHash);
    if (duplicateCheck.isDuplicate) {
      console.log(`Duplicate detected for ${file.name}, skipping`);
      return; // Skip this file
    }
    
    // Extract EXIF data and get image dimensions
    let exifData = {};
    let dimensions = { width: 1920, height: 1080 };
    
    try {
      // Extract EXIF data
      exifData = await exifr.parse(fileBuffer) || {};
      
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
      const photoPath = await objectStorage.uploadPhoto(fileBuffer, filename, file.mimeType);
      const thumbnailPath = await objectStorage.uploadThumbnail(thumbnailBuffer, filename, 'image/jpeg');
      
      console.log(`Drive: Uploaded to App Storage: ${photoPath}, ${thumbnailPath}`);
      
      // Create photo record
      const photoData = insertPhotoSchema.parse({
        filename,
        originalName: file.name,
        size: parseInt(file.size) || 0,
        format: file.mimeType.split('/')[1].toUpperCase(),
        width: dimensions.width,
        height: dimensions.height,
        filePath: photoPath,
        thumbnailPath: thumbnailPath,
        contentHash: contentHash,
        source: 'drive_import',
        // Extract EXIF camera data
        camera: exifData.Make && exifData.Model ? `${exifData.Make} ${exifData.Model}` : undefined,
        lens: exifData.LensModel || undefined,
        focalLength: exifData.FocalLength ? `${exifData.FocalLength}mm` : undefined,
        aperture: exifData.FNumber ? `f/${exifData.FNumber}` : undefined,
        iso: exifData.ISO ? String(exifData.ISO) : undefined,
        aiProcessingStatus: 'pending',
      });
      
      const photo = await storage.createPhoto(photoData);
      console.log('Photo imported from Drive:', photo.id);
      
      // TODO: Trigger AI processing
      // processAiTagging(photo.id, filePath);
      
    } catch (error) {
      console.error('Error processing Drive image:', error);
    }
  } catch (error) {
    console.error('Error processing Drive photo:', error);
  }
}

export async function getPhotosFromFolder(
  accessToken: string,
  refreshToken: string,
  folderId: string
): Promise<DrivePhotoImport[]> {
  await initializeDriveAuth(accessToken, refreshToken);
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  
  try {
    const response = await drive.files.list({
      q: `'${folderId}' in parents and mimeType contains 'image/' and trashed=false`,
      fields: 'files(id, name, mimeType, size, createdTime, modifiedTime)',
      pageSize: 100
    });
    
    return response.data.files?.map(file => ({
      fileId: file.id!,
      fileName: file.name!,
      mimeType: file.mimeType!,
      size: parseInt(file.size!) || 0,
      createdTime: new Date(file.createdTime!),
      modifiedTime: new Date(file.modifiedTime!)
    })) || [];
  } catch (error) {
    console.error('Error getting photos from folder:', error);
    throw error;
  }
}

function generateUniqueId(): string {
  return crypto.randomUUID();
}

// Auto-renewal function
export function scheduleWebhookRenewal(channelId: string, expirationTime: string): void {
  const expiration = parseInt(expirationTime);
  const renewalTime = expiration - (5 * 60 * 1000); // 5 minutes before expiration
  const now = Date.now();
  
  if (renewalTime > now) {
    setTimeout(async () => {
      console.log('Auto-renewing Drive webhook:', channelId);
      const channelInfo = activeChannels.get(channelId);
      if (channelInfo) {
        try {
          await stopFolderWatch(channelId);
          // Re-register would need to be called by the application with proper credentials
          console.log('Webhook stopped for renewal. Application should re-register.');
        } catch (error) {
          console.error('Error during webhook renewal:', error);
        }
      }
    }, renewalTime - now);
  }
}
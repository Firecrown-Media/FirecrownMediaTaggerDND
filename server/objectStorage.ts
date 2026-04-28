// Object Storage service for FIRE (Firecrown Image Recognition Engine)
// Adapted from blueprint:javascript_object_storage
import { Storage, File } from "@google-cloud/storage";
import { Response } from "express";
import { randomUUID } from "crypto";
import { Readable } from "stream";

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

// The object storage client is used to interact with the object storage service.
export const objectStorageClient = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: "json",
        subject_token_field_name: "access_token",
      },
    },
    universe_domain: "googleapis.com",
  },
  projectId: "",
});

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
    Object.setPrototypeOf(this, ObjectNotFoundError.prototype);
  }
}

// The object storage service for FIRE photo management
export class ObjectStorageService {
  constructor() {}

  // Gets the public object search paths.
  getPublicObjectSearchPaths(): Array<string> {
    const pathsStr = process.env.PUBLIC_OBJECT_SEARCH_PATHS || "";
    const paths = Array.from(
      new Set(
        pathsStr
          .split(",")
          .map((path) => path.trim())
          .filter((path) => path.length > 0)
      )
    );
    if (paths.length === 0) {
      throw new Error(
        "PUBLIC_OBJECT_SEARCH_PATHS not set. Create a bucket in 'Object Storage' " +
          "tool and set PUBLIC_OBJECT_SEARCH_PATHS env var (comma-separated paths)."
      );
    }
    return paths;
  }

  // Gets the private object directory.
  getPrivateObjectDir(): string {
    const dir = process.env.PRIVATE_OBJECT_DIR || "";
    if (!dir) {
      throw new Error(
        "PRIVATE_OBJECT_DIR not set. Create a bucket in 'Object Storage' " +
          "tool and set PRIVATE_OBJECT_DIR env var."
      );
    }
    return dir;
  }

  // Upload a photo to object storage
  async uploadPhoto(fileBuffer: Buffer, filename: string, mimeType: string): Promise<string> {
    const publicPath = this.getPublicObjectSearchPaths()[0];
    const objectPath = `${publicPath}/photos/${filename}`;
    
    const { bucketName, objectName } = parseObjectPath(objectPath);
    const bucket = objectStorageClient.bucket(bucketName);
    const file = bucket.file(objectName);

    // Upload the buffer
    await file.save(fileBuffer, {
      contentType: mimeType,
      metadata: {
        cacheControl: 'public, max-age=3600',
      },
    });

    // Return the path that can be used to retrieve the file
    return `/photos/${filename}`;
  }

  // Upload a thumbnail to object storage
  async uploadThumbnail(fileBuffer: Buffer, filename: string, mimeType: string): Promise<string> {
    const publicPath = this.getPublicObjectSearchPaths()[0];
    const objectPath = `${publicPath}/thumbnails/${filename}`;
    
    const { bucketName, objectName } = parseObjectPath(objectPath);
    const bucket = objectStorageClient.bucket(bucketName);
    const file = bucket.file(objectName);

    // Upload the buffer
    await file.save(fileBuffer, {
      contentType: mimeType,
      metadata: {
        cacheControl: 'public, max-age=3600',
      },
    });

    // Return the path that can be used to retrieve the file
    return `/thumbnails/${filename}`;
  }

  // Get a photo file from object storage
  async getPhoto(filename: string): Promise<File | null> {
    return this.searchPublicObject(`photos/${filename}`);
  }

  // Get a thumbnail file from object storage
  async getThumbnail(filename: string): Promise<File | null> {
    return this.searchPublicObject(`thumbnails/${filename}`);
  }

  // Search for a public object from the search paths.
  async searchPublicObject(filePath: string): Promise<File | null> {
    for (const searchPath of this.getPublicObjectSearchPaths()) {
      const fullPath = `${searchPath}/${filePath}`;

      // Full path format: /<bucket_name>/<object_name>
      const { bucketName, objectName } = parseObjectPath(fullPath);
      const bucket = objectStorageClient.bucket(bucketName);
      const file = bucket.file(objectName);

      // Check if file exists
      const [exists] = await file.exists();
      if (exists) {
        return file;
      }
    }

    return null;
  }

  // Download a photo buffer from object storage (for processing)
  async downloadPhotoBuffer(filename: string): Promise<Buffer> {
    const file = await this.getPhoto(filename);
    if (!file) {
      throw new ObjectNotFoundError();
    }

    const [buffer] = await file.download();
    return buffer;
  }

  // Downloads an object to the response (for serving to clients).
  async downloadObject(file: File, res: Response, cacheTtlSec: number = 3600) {
    try {
      // Get file metadata
      const [metadata] = await file.getMetadata();
      
      // Set appropriate headers
      res.set({
        "Content-Type": metadata.contentType || "application/octet-stream",
        "Content-Length": metadata.size,
        "Cache-Control": `public, max-age=${cacheTtlSec}`,
      });

      // Stream the file to the response
      const stream = file.createReadStream();

      stream.on("error", (err) => {
        console.error("Stream error:", err);
        if (!res.headersSent) {
          res.status(500).json({ error: "Error streaming file" });
        }
      });

      stream.pipe(res);
    } catch (error) {
      console.error("Error downloading file:", error);
      if (!res.headersSent) {
        res.status(500).json({ error: "Error downloading file" });
      }
    }
  }

  // Downloads an object as a buffer (for processing or zipping)
  async downloadObjectAsBuffer(file: File): Promise<Buffer> {
    const [buffer] = await file.download();
    return buffer;
  }

  // Delete a photo from object storage
  async deletePhoto(filename: string): Promise<void> {
    const file = await this.getPhoto(filename);
    if (file) {
      await file.delete();
    }
  }

  // Delete a thumbnail from object storage
  async deleteThumbnail(filename: string): Promise<void> {
    const file = await this.getThumbnail(filename);
    if (file) {
      await file.delete();
    }
  }
}

function parseObjectPath(path: string): {
  bucketName: string;
  objectName: string;
} {
  if (!path.startsWith("/")) {
    path = `/${path}`;
  }
  const pathParts = path.split("/");
  if (pathParts.length < 3) {
    throw new Error("Invalid path: must contain at least a bucket name");
  }

  const bucketName = pathParts[1];
  const objectName = pathParts.slice(2).join("/");

  return {
    bucketName,
    objectName,
  };
}

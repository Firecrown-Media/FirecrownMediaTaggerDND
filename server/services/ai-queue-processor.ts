import { storage } from "../storage.js";
import { processAiTagging } from "../routes.js";
import { db, pool } from "../db.js";
import { apiRateLimit } from "../../shared/schema.js";

class AiQueueProcessor {
  private isProcessing = false;
  private intervalId: NodeJS.Timeout | null = null;
  private readonly PROCESSING_INTERVAL = 6000; // 6 seconds between photos (10 per minute, respects 10 RPM limit for Gemini 2.5 Flash)

  constructor() {
    console.log("AI Queue Processor initialized");
  }

  start() {
    if (this.intervalId) {
      console.log("AI Queue Processor already running");
      return;
    }

    console.log(`Starting AI Queue Processor with ${this.PROCESSING_INTERVAL}ms interval`);
    this.intervalId = setInterval(() => {
      this.processNextPhoto();
    }, this.PROCESSING_INTERVAL);

    // Process immediately on start
    this.processNextPhoto();
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
      console.log("AI Queue Processor stopped");
    }
  }

  private async processNextPhoto() {
    if (this.isProcessing) {
      return; // Skip if already processing a photo
    }

    try {
      this.isProcessing = true;

      // Get all pending photos
      const pendingPhotos = await storage.getPhotos({
        aiProcessingStatus: "pending"
      });

      if (pendingPhotos.length === 0) {
        return; // No pending photos
      }

      // Determine optimal processing strategy
      const availableQuota = await this.getAvailableQuota();
      const optimalBatchSize = Math.min(pendingPhotos.length, availableQuota);

      if (optimalBatchSize > 0) {
        console.log(`Processing ${optimalBatchSize} photos (${pendingPhotos.length} pending, ${availableQuota} quota available)`);
        
        // Process the batch
        const photosToProcess = pendingPhotos.slice(0, optimalBatchSize);
        await this.processBatch(photosToProcess);
        
        // Record the API requests
        await this.recordRequests(optimalBatchSize);
      } else {
        console.log(`Rate limit reached, waiting for next window (${pendingPhotos.length} pending)`);
      }

    } catch (error) {
      console.error("Error in AI queue processor:", error);
    } finally {
      this.isProcessing = false;
    }
  }

  private async getAvailableQuota(): Promise<number> {
    try {
      const result = await pool.query('SELECT requests_count, window_start FROM api_rate_limit WHERE id = 1');
      
      if (!result.rows || result.rows.length === 0) {
        // Initialize the rate limit record if it doesn't exist
        await pool.query('INSERT INTO api_rate_limit (id, requests_count, window_start) VALUES (1, 0, NOW())');
        return 10;
      }

      const record = result.rows[0];
      const now = Date.now();
      const windowStart = new Date(record.window_start).getTime();
      const oneMinuteAgo = now - 60000;

      // If window is older than 60 seconds, reset it
      if (windowStart < oneMinuteAgo) {
        await pool.query('UPDATE api_rate_limit SET requests_count = 0, window_start = NOW() WHERE id = 1');
        return 10;
      }

      // Return available quota (10 RPM limit for Gemini 2.5 Flash)
      return Math.max(0, 10 - record.requests_count);
    } catch (error) {
      console.error("Error checking rate limit:", error);
      return 1; // Conservative fallback - process one at a time
    }
  }

  private async recordRequests(count: number): Promise<void> {
    try {
      await pool.query('UPDATE api_rate_limit SET requests_count = requests_count + $1 WHERE id = 1', [count]);
    } catch (error) {
      console.error("Error recording requests:", error);
    }
  }

  private async processBatch(photos: any[]): Promise<void> {
    // Process all photos in parallel for maximum efficiency
    const processingPromises = photos.map(async (photo) => {
      try {
        // Update status to processing
        await storage.updatePhoto(photo.id, {
          aiProcessingStatus: "processing"
        });

        console.log(`Processing photo ${photo.id}: ${photo.filename}`);
        
        // Process the photo
        await processAiTagging(photo.id, photo.filePath, photo.emailContentMarkdown || undefined);
        console.log(`Successfully processed photo ${photo.id}`);
        
      } catch (error) {
        console.error(`Failed to process photo ${photo.id}:`, error);
        
        // Determine error type and set appropriate status
        let errorStatus = "failed";
        if (error instanceof Error) {
          if (error.message.includes("quota") || error.message.includes("rate limit")) {
            errorStatus = "quota_exceeded";
          } else if (error.message.includes("request") || error.message.includes("network")) {
            errorStatus = "request_error";
          }
        }

        await storage.updatePhoto(photo.id, {
          aiProcessingStatus: errorStatus
        });
      }
    });

    // Wait for all photos in the batch to complete
    await Promise.all(processingPromises);
  }

  async getQueueStatus() {
    const pendingPhotos = await storage.getPhotos({
      aiProcessingStatus: "pending"
    });
    
    const processingPhotos = await storage.getPhotos({
      aiProcessingStatus: "processing"
    });

    return {
      pending: pendingPhotos.length,
      processing: processingPhotos.length,
      isRunning: this.intervalId !== null,
      processingInterval: this.PROCESSING_INTERVAL
    };
  }
}

export const aiQueueProcessor = new AiQueueProcessor();
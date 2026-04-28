import { pgTable, text, serial, integer, boolean, jsonb, timestamp, unique } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const groups = pgTable("groups", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  code: text("code").notNull().unique(), // AVN, BOT, ASY
  icon: text("icon").notNull(), // fas fa-plane, fas fa-ship, fas fa-star
  color: text("color").notNull(), // theme color
});

export const storyCodes = pgTable("story_codes", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // AVN-FL1025, BOT-EQ0892, etc.
  title: text("title").notNull(),
  groupId: integer("group_id").references(() => groups.id).notNull(),
  status: text("status").notNull().default("active"), // active, archived
});

export const photos = pgTable("photos", {
  id: serial("id").primaryKey(),
  filename: text("filename").notNull(),
  originalName: text("original_name").notNull(),
  size: integer("size").notNull(), // in bytes
  format: text("format").notNull(), // JPEG, PNG, TIFF, etc.
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  filePath: text("file_path").notNull(),
  thumbnailPath: text("thumbnail_path"),
  
  // Group and story assignment
  groupId: integer("group_id").references(() => groups.id),
  storyCodeId: integer("story_code_id").references(() => storyCodes.id),
  status: text("status").notNull().default("needs_review"), // needs_review, in_progress, approved, rejected, trashed
  
  // Source information
  source: text("source").notNull(), // email_import, manual_upload, drive_import, eml_import
  emailFrom: text("email_from"),
  emailSubject: text("email_subject"),
  emailDate: timestamp("email_date"),
  creditLine: text("credit_line"), // photo credit attribution
  
  // EML import specific fields
  emailTo: text("email_to"), // comma-separated recipients
  emailCc: text("email_cc"), // comma-separated CC recipients
  emailBcc: text("email_bcc"), // comma-separated BCC recipients
  emailReplyTo: text("email_reply_to"),
  emailMessageId: text("email_message_id"),
  emailInReplyTo: text("email_in_reply_to"),
  emailReferences: text("email_references"),
  emailContentMarkdown: text("email_content_markdown"), // email body in markdown format
  
  // EXIF data
  camera: text("camera"),
  lens: text("lens"),
  focalLength: text("focal_length"),
  aperture: text("aperture"),
  iso: text("iso"),
  
  // AI processing
  aiProcessingStatus: text("ai_processing_status").notNull().default("pending"), // pending, processing, completed, failed
  aiTags: jsonb("ai_tags").default([]), // array of generated tags
  confidence: integer("confidence"), // AI confidence score 0-100
  aiProvider: text("ai_provider"), // gemini, openai - tracks which AI service processed the photo
  
  // Duplicate detection
  contentHash: text("content_hash").unique(), // SHA-256 hash of file content for duplicate detection
  
  // Metadata
  uploadedAt: timestamp("uploaded_at").notNull().defaultNow(),
  processedAt: timestamp("processed_at"),
  trashedAt: timestamp("trashed_at"), // when item was moved to trash
  favored: boolean("favored").default(false),
});

export const tags = pgTable("tags", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  category: text("category").notNull(), // aviation, boating, astronomy, general
  isAiGenerated: boolean("is_ai_generated").default(false),
});

export const photoTags = pgTable("photo_tags", {
  id: serial("id").primaryKey(),
  photoId: integer("photo_id").references(() => photos.id).notNull(),
  tagId: integer("tag_id").references(() => tags.id).notNull(),
  confidence: integer("confidence"), // AI confidence if AI generated
  verified: boolean("verified").default(false), // manually verified by editor
}, (table) => ({
  uniquePhotoTag: unique().on(table.photoId, table.tagId), // Prevent duplicate photo-tag relationships
}));

export const photoStoryCodes = pgTable("photo_story_codes", {
  id: serial("id").primaryKey(),
  photoId: integer("photo_id").references(() => photos.id, { onDelete: "cascade" }).notNull(),
  storyCodeId: integer("story_code_id").references(() => storyCodes.id, { onDelete: "cascade" }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const creditAuthors = pgTable("credit_authors", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const photoCreditAuthors = pgTable("photo_credit_authors", {
  id: serial("id").primaryKey(),
  photoId: integer("photo_id").references(() => photos.id, { onDelete: "cascade" }).notNull(),
  creditAuthorId: integer("credit_author_id").references(() => creditAuthors.id, { onDelete: "cascade" }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// API rate limiting table for intelligent batch processing
export const apiRateLimit = pgTable("api_rate_limit", {
  id: integer("id").primaryKey().default(1), // Always 1 - single row table
  requestsCount: integer("requests_count").notNull().default(0),
  windowStart: timestamp("window_start").notNull().defaultNow(),
});

// Insert schemas
export const insertGroupSchema = createInsertSchema(groups).omit({
  id: true,
});

export const insertStoryCodeSchema = createInsertSchema(storyCodes).omit({
  id: true,
});

export const insertPhotoSchema = createInsertSchema(photos).omit({
  id: true,
  uploadedAt: true,
  processedAt: true,
});

export const insertTagSchema = createInsertSchema(tags).omit({
  id: true,
});

export const insertPhotoTagSchema = createInsertSchema(photoTags).omit({
  id: true,
});

export const insertPhotoStoryCodeSchema = createInsertSchema(photoStoryCodes).omit({
  id: true,
  createdAt: true,
});

export const insertCreditAuthorSchema = createInsertSchema(creditAuthors).omit({
  id: true,
  createdAt: true,
});

export const insertPhotoCreditAuthorSchema = createInsertSchema(photoCreditAuthors).omit({
  id: true,
  createdAt: true,
});

export const insertApiRateLimitSchema = createInsertSchema(apiRateLimit).omit({
  id: true,
});

// Types
export type Group = typeof groups.$inferSelect;
export type InsertGroup = z.infer<typeof insertGroupSchema>;

export type StoryCode = typeof storyCodes.$inferSelect;
export type InsertStoryCode = z.infer<typeof insertStoryCodeSchema>;

export type Photo = typeof photos.$inferSelect;
export type InsertPhoto = z.infer<typeof insertPhotoSchema>;

export type Tag = typeof tags.$inferSelect;
export type InsertTag = z.infer<typeof insertTagSchema>;

export type PhotoTag = typeof photoTags.$inferSelect;
export type InsertPhotoTag = z.infer<typeof insertPhotoTagSchema>;

export type PhotoStoryCode = typeof photoStoryCodes.$inferSelect;
export type InsertPhotoStoryCode = z.infer<typeof insertPhotoStoryCodeSchema>;

export type CreditAuthor = typeof creditAuthors.$inferSelect;
export type InsertCreditAuthor = z.infer<typeof insertCreditAuthorSchema>;

export type PhotoCreditAuthor = typeof photoCreditAuthors.$inferSelect;
export type InsertPhotoCreditAuthor = z.infer<typeof insertPhotoCreditAuthorSchema>;

export type ApiRateLimit = typeof apiRateLimit.$inferSelect;
export type InsertApiRateLimit = z.infer<typeof insertApiRateLimitSchema>;

// Extended types for frontend
export type PhotoWithDetails = Photo & {
  storyCode?: StoryCode;
  storyCodes?: StoryCode[];
  group?: Group;
  tags: (Tag & { confidence?: number; verified: boolean })[];
  creditAuthors?: CreditAuthor[];
};

export type GroupWithCounts = Group & {
  photoCount: number;
};

export type StatusCount = {
  status: string;
  count: number;
  color: string;
};

// Database relations
export const groupsRelations = relations(groups, ({ many }) => ({
  storyCodes: many(storyCodes),
}));

export const storyCodesRelations = relations(storyCodes, ({ one, many }) => ({
  group: one(groups, {
    fields: [storyCodes.groupId],
    references: [groups.id],
  }),
  photos: many(photos),
}));

export const photosRelations = relations(photos, ({ one, many }) => ({
  group: one(groups, {
    fields: [photos.groupId],
    references: [groups.id],
  }),
  storyCode: one(storyCodes, {
    fields: [photos.storyCodeId],
    references: [storyCodes.id],
  }),
  photoTags: many(photoTags),
  photoStoryCodes: many(photoStoryCodes),
  photoCreditAuthors: many(photoCreditAuthors),
}));

export const tagsRelations = relations(tags, ({ many }) => ({
  photoTags: many(photoTags),
}));

export const photoTagsRelations = relations(photoTags, ({ one }) => ({
  photo: one(photos, {
    fields: [photoTags.photoId],
    references: [photos.id],
  }),
  tag: one(tags, {
    fields: [photoTags.tagId],
    references: [tags.id],
  }),
}));

export const photoStoryCodesRelations = relations(photoStoryCodes, ({ one }) => ({
  photo: one(photos, {
    fields: [photoStoryCodes.photoId],
    references: [photos.id],
  }),
  storyCode: one(storyCodes, {
    fields: [photoStoryCodes.storyCodeId],
    references: [storyCodes.id],
  }),
}));

export const creditAuthorsRelations = relations(creditAuthors, ({ many }) => ({
  photoCreditAuthors: many(photoCreditAuthors),
}));

export const photoCreditAuthorsRelations = relations(photoCreditAuthors, ({ one }) => ({
  photo: one(photos, {
    fields: [photoCreditAuthors.photoId],
    references: [photos.id],
  }),
  creditAuthor: one(creditAuthors, {
    fields: [photoCreditAuthors.creditAuthorId],
    references: [creditAuthors.id],
  }),
}));

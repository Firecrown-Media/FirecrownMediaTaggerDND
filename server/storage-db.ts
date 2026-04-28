import { eq, and, desc, ilike, inArray, notInArray, count, or, isNull, ne, isNotNull, exists, sql } from "drizzle-orm";
import { db } from "./db";
import { 
  groups, 
  storyCodes, 
  photos, 
  tags, 
  photoTags,
  photoStoryCodes,
  creditAuthors,
  photoCreditAuthors,
  type Group,
  type InsertGroup,
  type StoryCode,
  type InsertStoryCode,
  type Photo,
  type InsertPhoto,
  type Tag,
  type InsertTag,
  type PhotoTag,
  type InsertPhotoTag,
  type PhotoStoryCode,
  type InsertPhotoStoryCode,
  type CreditAuthor,
  type InsertCreditAuthor,
  type PhotoCreditAuthor,
  type InsertPhotoCreditAuthor,
  type PhotoWithDetails,
  type GroupWithCounts,
  type StatusCount
} from "@shared/schema";
import type { IStorage } from "./storage";

export class DatabaseStorage implements IStorage {
  async getGroups(): Promise<Group[]> {
    const groups_data = await db.select().from(groups);
    
    // Sort case-insensitively in application layer
    return groups_data.sort((a, b) => 
      a.name.toLowerCase().localeCompare(b.name.toLowerCase())
    );
  }

  async getGroupsWithCounts(): Promise<GroupWithCounts[]> {
    const groupsWithCounts = await db
      .select({
        id: groups.id,
        name: groups.name,
        code: groups.code,
        icon: groups.icon,
        color: groups.color,
        photoCount: count(photos.id),
      })
      .from(groups)
      .leftJoin(photos, and(eq(groups.id, photos.groupId), ne(photos.status, "trashed")))
      .groupBy(groups.id);

    // Sort case-insensitively in application layer
    return groupsWithCounts.sort((a, b) => 
      a.name.toLowerCase().localeCompare(b.name.toLowerCase())
    );
  }

  async createGroup(group: InsertGroup): Promise<Group> {
    const [created] = await db.insert(groups).values(group).returning();
    return created;
  }

  async getStoryCodes(): Promise<StoryCode[]> {
    // Get story codes that are currently assigned to non-trashed photos via junction table
    const usedStoryCodeIds = await db
      .selectDistinct({ id: photoStoryCodes.storyCodeId })
      .from(photoStoryCodes)
      .innerJoin(photos, eq(photoStoryCodes.photoId, photos.id))
      .where(ne(photos.status, "trashed"));

    if (usedStoryCodeIds.length === 0) {
      return [];
    }
    
    // Return only story codes that are actually in use
    const storyCodes_data = await db
      .select()
      .from(storyCodes)
      .where(inArray(storyCodes.id, usedStoryCodeIds.map(r => r.id)));
    
    // Sort case-insensitively in application layer
    return storyCodes_data.sort((a, b) => 
      a.code.toLowerCase().localeCompare(b.code.toLowerCase())
    );
  }

  async getAllStoryCodes(): Promise<StoryCode[]> {
    return await db.select().from(storyCodes);
  }

  async getStoryCodesByGroup(groupId: number): Promise<StoryCode[]> {
    return await db
      .select()
      .from(storyCodes)
      .where(eq(storyCodes.groupId, groupId));
  }

  async createStoryCode(storyCode: InsertStoryCode): Promise<StoryCode> {
    const [created] = await db.insert(storyCodes).values(storyCode).returning();
    return created;
  }

  async getPhotos(filters?: {
    groupId?: number;
    storyCodeId?: number;
    status?: string;
    source?: string;
    aiProcessingStatus?: string;
    tagIds?: number[];
    search?: string;
    favored?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<PhotoWithDetails[]> {
    let query = db
      .select({
        photo: photos,
        group: groups,
      })
      .from(photos)
      .leftJoin(groups, eq(photos.groupId, groups.id))
      .orderBy(desc(photos.uploadedAt));

    const conditions = [];
    
    // Always exclude trashed photos unless specifically requesting them
    if (!filters?.status || filters.status !== "trashed") {
      conditions.push(ne(photos.status, "trashed"));
    }
    
    if (filters) {
      if (filters.groupId) {
        conditions.push(eq(photos.groupId, filters.groupId));
      }
      
      if (filters.storyCodeId) {
        // Filter by story code using junction table only
        conditions.push(
          exists(
            db.select()
              .from(photoStoryCodes)
              .where(
                and(
                  eq(photoStoryCodes.photoId, photos.id),
                  eq(photoStoryCodes.storyCodeId, filters.storyCodeId)
                )
              )
          )
        );
      }
      
      if (filters.status) {
        conditions.push(eq(photos.status, filters.status));
      }
      
      if (filters.source) {
        conditions.push(eq(photos.source, filters.source));
      }
      
      if (filters.aiProcessingStatus) {
        if (filters.aiProcessingStatus === 'failed') {
          // When filtering for "failed", include all error types
          conditions.push(
            or(
              eq(photos.aiProcessingStatus, 'failed'),
              eq(photos.aiProcessingStatus, 'quota_exceeded'),
              eq(photos.aiProcessingStatus, 'request_error')
            )
          );
        } else {
          // For other statuses, match exactly
          conditions.push(eq(photos.aiProcessingStatus, filters.aiProcessingStatus));
        }
      }
      
      if (filters.favored !== undefined) {
        conditions.push(eq(photos.favored, filters.favored));
      }
      
      if (filters.search) {
        let searchTerms;
        
        // Try to parse as JSON (new structured search)
        try {
          searchTerms = JSON.parse(filters.search);
        } catch {
          // Fallback to legacy search if not JSON
          searchTerms = { general: [filters.search], tags: [], stories: [], files: [], credits: [] };
        }
        
        const searchConditions = [];
        
        // Handle tag-specific searches - ALL tags must be present (AND logic)
        if (searchTerms.tags && searchTerms.tags.length > 0) {
          for (const tagTerm of searchTerms.tags) {
            if (tagTerm.trim()) {
              searchConditions.push(
                inArray(photos.id, 
                  db.select({ photoId: photoTags.photoId })
                    .from(photoTags)
                    .innerJoin(tags, eq(photoTags.tagId, tags.id))
                    .where(ilike(tags.name, `%${tagTerm.trim()}%`))
                )
              );
            }
          }
        }
        
        // Handle story-specific searches - ALL stories must be present (AND logic)
        if (searchTerms.stories && searchTerms.stories.length > 0) {
          for (const storyTerm of searchTerms.stories) {
            if (storyTerm.trim()) {
              searchConditions.push(
                inArray(photos.id, 
                  db.select({ photoId: photoStoryCodes.photoId })
                    .from(photoStoryCodes)
                    .innerJoin(storyCodes, eq(photoStoryCodes.storyCodeId, storyCodes.id))
                    .where(or(
                      ilike(storyCodes.code, `%${storyTerm.trim()}%`),
                      ilike(storyCodes.title, `%${storyTerm.trim()}%`)
                    ))
                )
              );
            }
          }
        }
        
        // Handle credit-specific searches - ALL credit terms must be present (AND logic)
        if (searchTerms.credits && searchTerms.credits.length > 0) {
          for (const creditTerm of searchTerms.credits) {
            if (creditTerm.trim()) {
              searchConditions.push(
                inArray(photos.id, 
                  db.select({ photoId: photoCreditAuthors.photoId })
                    .from(photoCreditAuthors)
                    .innerJoin(creditAuthors, eq(photoCreditAuthors.creditAuthorId, creditAuthors.id))
                    .where(ilike(creditAuthors.name, `%${creditTerm.trim()}%`))
                )
              );
            }
          }
        }
        
        // Handle file-specific searches - ALL file terms must be present (AND logic)
        if (searchTerms.files && searchTerms.files.length > 0) {
          for (const fileTerm of searchTerms.files) {
            if (fileTerm.trim()) {
              searchConditions.push(
                ilike(photos.originalName, `%${fileTerm.trim()}%`)
              );
            }
          }
        }
        
        // Handle general search terms - ALL general terms must be present (AND logic)
        if (searchTerms.general && searchTerms.general.length > 0) {
          for (const generalTerm of searchTerms.general) {
            if (generalTerm.trim()) {
              searchConditions.push(
                or(
                  ilike(photos.originalName, `%${generalTerm.trim()}%`),
                  // Subquery to check if photo has matching tags
                  inArray(photos.id, 
                    db.select({ photoId: photoTags.photoId })
                      .from(photoTags)
                      .innerJoin(tags, eq(photoTags.tagId, tags.id))
                      .where(ilike(tags.name, `%${generalTerm.trim()}%`))
                  ),
                  // Subquery to check if photo has matching story codes  
                  inArray(photos.id, 
                    db.select({ photoId: photoStoryCodes.photoId })
                      .from(photoStoryCodes)
                      .innerJoin(storyCodes, eq(photoStoryCodes.storyCodeId, storyCodes.id))
                      .where(or(
                        ilike(storyCodes.code, `%${generalTerm.trim()}%`),
                        ilike(storyCodes.title, `%${generalTerm.trim()}%`)
                      ))
                  ),
                  // Subquery to check if photo has matching credit authors
                  inArray(photos.id, 
                    db.select({ photoId: photoCreditAuthors.photoId })
                      .from(photoCreditAuthors)
                      .innerJoin(creditAuthors, eq(photoCreditAuthors.creditAuthorId, creditAuthors.id))
                      .where(ilike(creditAuthors.name, `%${generalTerm.trim()}%`))
                  )
                )
              );
            }
          }
        }
        
        // Combine all search conditions with AND logic
        if (searchConditions.length > 0) {
          conditions.push(and(...searchConditions));
        }
      }
    }
    
    if (conditions.length > 0) {
      query = query.where(and(...conditions));
    }

    // Apply pagination if specified
    if (filters?.limit !== undefined) {
      query = query.limit(filters.limit);
    }
    if (filters?.offset !== undefined) {
      query = query.offset(filters.offset);
    }

    const results = await query;
    
    // Get tags and story codes for each photo
    const photoIds = results.map(r => r.photo.id);
    
    const photoTagsData = photoIds.length > 0 ? await db
      .select({
        photoTag: photoTags,
        tag: tags,
      })
      .from(photoTags)
      .innerJoin(tags, eq(photoTags.tagId, tags.id))
      .where(inArray(photoTags.photoId, photoIds)) : [];

    const photoStoryCodesData = photoIds.length > 0 ? await db
      .select({
        photoStoryCode: photoStoryCodes,
        storyCode: storyCodes,
      })
      .from(photoStoryCodes)
      .innerJoin(storyCodes, eq(photoStoryCodes.storyCodeId, storyCodes.id))
      .where(inArray(photoStoryCodes.photoId, photoIds)) : [];

    const photoCreditAuthorsData = photoIds.length > 0 ? await db
      .select({
        photoCreditAuthor: photoCreditAuthors,
        creditAuthor: creditAuthors,
      })
      .from(photoCreditAuthors)
      .innerJoin(creditAuthors, eq(photoCreditAuthors.creditAuthorId, creditAuthors.id))
      .where(inArray(photoCreditAuthors.photoId, photoIds)) : [];

    // Group tags by photo ID
    const tagsByPhotoId = photoTagsData.reduce((acc, { photoTag, tag }) => {
      if (!acc[photoTag.photoId]) {
        acc[photoTag.photoId] = [];
      }
      acc[photoTag.photoId].push({
        ...tag,
        confidence: photoTag.confidence,
        verified: photoTag.verified,
      });
      return acc;
    }, {} as Record<number, (Tag & { confidence?: number; verified: boolean })[]>);

    // Group story codes by photo ID
    const storyCodesByPhotoId = photoStoryCodesData.reduce((acc, { photoStoryCode, storyCode }) => {
      if (!acc[photoStoryCode.photoId]) {
        acc[photoStoryCode.photoId] = [];
      }
      acc[photoStoryCode.photoId].push(storyCode);
      return acc;
    }, {} as Record<number, StoryCode[]>);

    // Group credit authors by photo ID
    const creditAuthorsByPhotoId = photoCreditAuthorsData.reduce((acc, { photoCreditAuthor, creditAuthor }) => {
      if (!acc[photoCreditAuthor.photoId]) {
        acc[photoCreditAuthor.photoId] = [];
      }
      acc[photoCreditAuthor.photoId].push(creditAuthor);
      return acc;
    }, {} as Record<number, CreditAuthor[]>);

    return results.map(({ photo, group }) => ({
      ...photo,
      storyCodes: storyCodesByPhotoId[photo.id] || [],
      group: group || undefined,
      tags: tagsByPhotoId[photo.id] || [],
      creditAuthors: creditAuthorsByPhotoId[photo.id] || [],
    }));
  }

  async getPhoto(id: number): Promise<PhotoWithDetails | undefined> {
    // Fetch photo by ID directly without status filtering to allow thumbnail access for all photos
    const result = await db
      .select({
        photo: photos,
        group: groups,
      })
      .from(photos)
      .leftJoin(groups, eq(photos.groupId, groups.id))
      .where(eq(photos.id, id))
      .limit(1);

    if (result.length === 0) {
      return undefined;
    }

    const { photo, group } = result[0];

    // Get tags for this photo
    const photoTagsData = await db
      .select({
        photoTag: photoTags,
        tag: tags,
      })
      .from(photoTags)
      .innerJoin(tags, eq(photoTags.tagId, tags.id))
      .where(eq(photoTags.photoId, id));

    // Get story codes for this photo
    const photoStoryCodesData = await db
      .select({
        photoStoryCode: photoStoryCodes,
        storyCode: storyCodes,
      })
      .from(photoStoryCodes)
      .innerJoin(storyCodes, eq(photoStoryCodes.storyCodeId, storyCodes.id))
      .where(eq(photoStoryCodes.photoId, id));

    // Get credit authors for this photo
    const photoCreditAuthorsData = await db
      .select({
        photoCreditAuthor: photoCreditAuthors,
        creditAuthor: creditAuthors,
      })
      .from(photoCreditAuthors)
      .innerJoin(creditAuthors, eq(photoCreditAuthors.creditAuthorId, creditAuthors.id))
      .where(eq(photoCreditAuthors.photoId, id));

    return {
      ...photo,
      storyCodes: photoStoryCodesData.map(r => r.storyCode),
      group: group || undefined,
      tags: photoTagsData.map(r => ({
        ...r.tag,
        confidence: r.photoTag.confidence,
        verified: r.photoTag.verified,
      })),
      creditAuthors: photoCreditAuthorsData.map(r => r.creditAuthor),
    };
  }

  async createPhoto(photo: InsertPhoto): Promise<Photo> {
    const [created] = await db.insert(photos).values(photo).returning();
    return created;
  }

  async updatePhoto(id: number, updates: Partial<Photo>): Promise<Photo> {
    const [updated] = await db
      .update(photos)
      .set(updates)
      .where(eq(photos.id, id))
      .returning();
    
    return updated;
  }

  async deletePhoto(id: number): Promise<boolean> {
    const result = await db.delete(photos).where(eq(photos.id, id));
    
    // If deletion was successful, cleanup unused story codes and tags
    if (result.rowCount > 0) {
      await this.cleanupUnusedStoryCodes();
      await this.cleanupUnusedTags();
    }
    
    return result.rowCount > 0;
  }
  
  // Duplicate detection methods
  async findPhotoByHash(contentHash: string): Promise<Photo | undefined> {
    const result = await db
      .select()
      .from(photos)
      .where(eq(photos.contentHash, contentHash))
      .limit(1);
    
    return result.length > 0 ? result[0] : undefined;
  }
  
  async checkForDuplicate(contentHash: string): Promise<{ isDuplicate: boolean; existingPhoto?: Photo }> {
    const existingPhoto = await this.findPhotoByHash(contentHash);
    return {
      isDuplicate: !!existingPhoto,
      existingPhoto: existingPhoto
    };
  }

  async getTags(): Promise<Tag[]> {
    // Only return tags that are currently in use by non-trashed photos
    const tagsInUse = await db
      .selectDistinct({ tag: tags })
      .from(tags)
      .innerJoin(photoTags, eq(tags.id, photoTags.tagId))
      .innerJoin(photos, eq(photoTags.photoId, photos.id))
      .where(ne(photos.status, "trashed"));
    
    // Sort case-insensitively in application layer
    const sortedTags = tagsInUse.map(r => r.tag).sort((a, b) => 
      a.name.toLowerCase().localeCompare(b.name.toLowerCase())
    );
    
    return sortedTags;
  }

  async getAllTags(): Promise<Tag[]> {
    // Return ALL tags regardless of usage (for AI processing)
    const allTags = await db
      .select()
      .from(tags)
      .orderBy(sql`lower(${tags.name})`);
    
    return allTags;
  }

  async getTagsByCategory(category: string): Promise<Tag[]> {
    const tags_data = await db
      .select()
      .from(tags)
      .where(eq(tags.category, category));
    
    // Sort case-insensitively in application layer
    return tags_data.sort((a, b) => 
      a.name.toLowerCase().localeCompare(b.name.toLowerCase())
    );
  }

  async createTag(tag: InsertTag): Promise<Tag> {
    const [created] = await db.insert(tags).values(tag).returning();
    return created;
  }

  async addPhotoTag(photoTag: InsertPhotoTag): Promise<PhotoTag> {
    try {
      // Check if this photo-tag relationship already exists
      const existing = await db
        .select()
        .from(photoTags)
        .where(and(
          eq(photoTags.photoId, photoTag.photoId),
          eq(photoTags.tagId, photoTag.tagId)
        ))
        .limit(1);

      if (existing.length > 0) {
        // Return the existing relationship instead of creating a duplicate
        return existing[0];
      }

      // Create new relationship if it doesn't exist
      const [created] = await db.insert(photoTags).values(photoTag).returning();
      return created;
    } catch (error) {
      // Handle unique constraint violation (fallback if the check above misses timing issues)
      if (error.code === '23505' && error.constraint === 'photo_tags_photo_id_tag_id_unique') {
        // Fetch and return the existing relationship
        const [existing] = await db
          .select()
          .from(photoTags)
          .where(and(
            eq(photoTags.photoId, photoTag.photoId),
            eq(photoTags.tagId, photoTag.tagId)
          ))
          .limit(1);
        return existing;
      }
      throw error;
    }
  }

  async removePhotoTag(photoId: number, tagId: number): Promise<boolean> {
    try {
      const result = await db
        .delete(photoTags)
        .where(and(eq(photoTags.photoId, photoId), eq(photoTags.tagId, tagId)));
      
      // If removal was successful, check if tag is now unused and clean it up
      if (result.rowCount > 0) {
        try {
          await this.cleanupUnusedTags();
        } catch (cleanupError) {
          // Log cleanup error but don't fail the main operation
          console.error('Error during tag cleanup:', cleanupError);
        }
      }
      
      return result.rowCount > 0;
    } catch (error) {
      console.error(`Error removing photo tag: photoId=${photoId}, tagId=${tagId}`, error);
      throw error;
    }
  }

  async updatePhotoTagVerification(photoId: number, tagId: number, verified: boolean): Promise<boolean> {
    const result = await db
      .update(photoTags)
      .set({ verified })
      .where(and(eq(photoTags.photoId, photoId), eq(photoTags.tagId, tagId)));
    return result.rowCount > 0;
  }

  async addPhotoStoryCode(photoStoryCode: InsertPhotoStoryCode): Promise<PhotoStoryCode> {
    const [newPhotoStoryCode] = await db
      .insert(photoStoryCodes)
      .values(photoStoryCode)
      .returning();
    return newPhotoStoryCode;
  }

  async removePhotoStoryCode(photoId: number, storyCodeId: number): Promise<boolean> {
    const result = await db
      .delete(photoStoryCodes)
      .where(and(eq(photoStoryCodes.photoId, photoId), eq(photoStoryCodes.storyCodeId, storyCodeId)));
    
    // If removal was successful, check if story code is now unused and clean it up
    if (result.rowCount > 0) {
      await this.cleanupUnusedStoryCodes();
    }
    
    return result.rowCount > 0;
  }

  // Clean up story codes that are no longer used by any photos
  private async cleanupUnusedStoryCodes(): Promise<void> {
    try {
      // Get all story code IDs that are currently in use via junction table only
      const usedStoryCodeIds = await db
        .selectDistinct({ id: photoStoryCodes.storyCodeId })
        .from(photoStoryCodes);
      
      if (usedStoryCodeIds.length === 0) {
        // Delete all story codes if none are in use
        const deleteResult = await db.delete(storyCodes);
        // Silently clean up all unused story codes
      } else {
        // Find story codes that exist but are not referenced in photo_story_codes at all
        const usedIds = usedStoryCodeIds.map(r => r.id);
        
        // Only delete story codes that have NO references in photo_story_codes table
        const deleteResult = await db.delete(storyCodes).where(
          notInArray(storyCodes.id, usedIds)
        );
        // Silently clean up unused story codes
      }
    } catch (error) {
      console.error('Error in cleanupUnusedStoryCodes:', error);
      // Don't re-throw the error - the main story code removal operation should succeed
    }
  }

  // Clean up tags that are no longer used by any photos
  private async cleanupUnusedTags(): Promise<void> {
    try {
      // Get all tag IDs that are currently in use via ANY photo_tags relationship (not just non-trashed photos)
      const usedTagIds = await db
        .selectDistinct({ id: photoTags.tagId })
        .from(photoTags);
      
      if (usedTagIds.length === 0) {
        // Delete all tags if none are in use
        const deleteResult = await db.delete(tags);
        // Silently clean up all unused tags
      } else {
        // Find tags that exist but are not referenced in photo_tags at all
        const usedIds = usedTagIds.map(r => r.id);
        
        // Only delete tags that have NO references in photo_tags table
        const deleteResult = await db.delete(tags).where(
          notInArray(tags.id, usedIds)
        );
        // Silently clean up unused tags
      }
    } catch (error) {
      console.error('Error in cleanupUnusedTags:', error);
      // Don't re-throw the error - the main tag removal operation should succeed
    }
  }

  async getPhotoStoryCodes(photoId: number): Promise<StoryCode[]> {
    const results = await db
      .select({ storyCode: storyCodes })
      .from(photoStoryCodes)
      .innerJoin(storyCodes, eq(photoStoryCodes.storyCodeId, storyCodes.id))
      .where(eq(photoStoryCodes.photoId, photoId));
    
    return results.map(r => r.storyCode);
  }

  async getCreditAuthors(): Promise<CreditAuthor[]> {
    const creditAuthors_data = await db.select().from(creditAuthors);
    
    // Sort case-insensitively in application layer
    return creditAuthors_data.sort((a, b) => 
      a.name.toLowerCase().localeCompare(b.name.toLowerCase())
    );
  }

  async createCreditAuthor(creditAuthor: InsertCreditAuthor): Promise<CreditAuthor> {
    const [created] = await db.insert(creditAuthors).values(creditAuthor).returning();
    return created;
  }

  async getOrCreateCreditAuthor(name: string): Promise<CreditAuthor> {
    // Always create a new author with the exact name entered by the user
    // This preserves the exact capitalization and formatting the user wants
    
    // First try to find exact match
    const existing = await db
      .select()
      .from(creditAuthors)
      .where(eq(creditAuthors.name, name))
      .limit(1);

    if (existing.length > 0) {
      return existing[0];
    }

    // Create new author with exact name - no fuzzy matching for credit line display
    // The search functionality will handle finding similar authors when searching
    return await this.createCreditAuthor({ name });
  }

  private calculateSimilarity(str1: string, str2: string): number {
    // Normalize strings for comparison
    const normalize = (str: string) => str.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
    const a = normalize(str1);
    const b = normalize(str2);
    
    if (a === b) return 1.0;
    
    // Check if one is a substring of the other (for middle initial variations)
    if (a.includes(b) || b.includes(a)) return 0.85;
    
    // Simple Levenshtein distance calculation
    const matrix = Array(b.length + 1).fill(null).map(() => Array(a.length + 1).fill(null));
    
    for (let i = 0; i <= a.length; i++) matrix[0][i] = i;
    for (let j = 0; j <= b.length; j++) matrix[j][0] = j;
    
    for (let j = 1; j <= b.length; j++) {
      for (let i = 1; i <= a.length; i++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        matrix[j][i] = Math.min(
          matrix[j - 1][i] + 1,     // deletion
          matrix[j][i - 1] + 1,     // insertion
          matrix[j - 1][i - 1] + cost // substitution
        );
      }
    }
    
    const maxLength = Math.max(a.length, b.length);
    return maxLength === 0 ? 1.0 : (maxLength - matrix[b.length][a.length]) / maxLength;
  }

  async addPhotoCreditAuthor(photoCreditAuthor: InsertPhotoCreditAuthor): Promise<PhotoCreditAuthor> {
    try {
      const [created] = await db.insert(photoCreditAuthors).values(photoCreditAuthor).returning();
      return created;
    } catch (error: any) {
      // If it's a unique constraint violation, find and return the existing record
      if (error.message?.includes('unique_photo_credit_author') || error.code === '23505') {
        const existing = await db
          .select()
          .from(photoCreditAuthors)
          .where(and(
            eq(photoCreditAuthors.photoId, photoCreditAuthor.photoId),
            eq(photoCreditAuthors.creditAuthorId, photoCreditAuthor.creditAuthorId)
          ))
          .limit(1);
        
        if (existing.length > 0) {
          return existing[0];
        }
      }
      
      // Re-throw if it's a different error
      throw error;
    }
  }

  async removePhotoCreditAuthor(photoId: number, creditAuthorId: number): Promise<boolean> {
    const result = await db
      .delete(photoCreditAuthors)
      .where(and(eq(photoCreditAuthors.photoId, photoId), eq(photoCreditAuthors.creditAuthorId, creditAuthorId)));
    return result.rowCount > 0;
  }

  async getPhotoCreditAuthors(photoId: number): Promise<CreditAuthor[]> {
    const results = await db
      .select({ creditAuthor: creditAuthors })
      .from(photoCreditAuthors)
      .innerJoin(creditAuthors, eq(photoCreditAuthors.creditAuthorId, creditAuthors.id))
      .where(eq(photoCreditAuthors.photoId, photoId));
    
    return results.map(r => r.creditAuthor);
  }

  async updatePhotoCreditLine(photoId: number, creditLine: string): Promise<void> {
    // Parse credit line into individual authors
    const authorNames = creditLine.split('/').map(name => name.trim()).filter(name => name.length > 0);
    
    // Remove existing credit authors for this photo
    await db.delete(photoCreditAuthors).where(eq(photoCreditAuthors.photoId, photoId));
    
    // Add new credit authors
    for (const authorName of authorNames) {
      const author = await this.getOrCreateCreditAuthor(authorName);
      await this.addPhotoCreditAuthor({
        photoId,
        creditAuthorId: author.id,
      });
    }
    
    // Update the creditLine field in photos table
    await db
      .update(photos)
      .set({ creditLine })
      .where(eq(photos.id, photoId));
  }

  async getStatusCounts(): Promise<StatusCount[]> {
    // Get status counts excluding trashed photos for "All Statuses" view
    const counts = await db
      .select({
        status: photos.status,
        count: count(photos.id),
      })
      .from(photos)
      .where(ne(photos.status, "trashed"))
      .groupBy(photos.status);

    return counts.map(({ status, count }) => ({
      status,
      count,
      color: this.getStatusColor(status),
    }));
  }

  async getAiProcessingCounts(): Promise<{ pending: number; processing: number; completed: number; failed: number }> {
    const counts = await db
      .select({
        status: photos.aiProcessingStatus,
        count: count(photos.id),
      })
      .from(photos)
      .where(ne(photos.status, "trashed"))
      .groupBy(photos.aiProcessingStatus);

    const result = {
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
    };

    counts.forEach(({ status, count }) => {
      if (status === 'pending') {
        result.pending = count;
      } else if (status === 'processing') {
        result.processing = count;
      } else if (status === 'completed') {
        result.completed = count;
      } else if (status === 'failed' || status === 'quota_exceeded' || status === 'request_error') {
        // Combine all error types into "failed" category
        result.failed += count;
      }
    });

    return result;
  }

  private getStatusColor(status: string): string {
    switch (status) {
      case "needs_review": return "#f59e0b";
      case "approved": return "#10b981";
      case "rejected": return "#ef4444";
      case "trashed": return "#6b7280";
      default: return "#6b7280";
    }
  }
}
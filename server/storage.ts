import { 
  groups, 
  storyCodes, 
  photos, 
  tags, 
  photoTags,
  creditAuthors,
  photoCreditAuthors,
  photoStoryCodes,
  type Group, 
  type StoryCode, 
  type Photo, 
  type Tag, 
  type PhotoTag,
  type CreditAuthor,
  type PhotoCreditAuthor,
  type PhotoStoryCode,
  type InsertGroup, 
  type InsertStoryCode, 
  type InsertPhoto, 
  type InsertTag,
  type InsertPhotoTag,
  type InsertCreditAuthor,
  type InsertPhotoCreditAuthor,
  type InsertPhotoStoryCode,
  type PhotoWithDetails,
  type GroupWithCounts,
  type StatusCount
} from "@shared/schema";

export interface IStorage {
  // Groups
  getGroups(): Promise<Group[]>;
  getGroupsWithCounts(): Promise<GroupWithCounts[]>;
  createGroup(group: InsertGroup): Promise<Group>;
  
  // Story Codes
  getStoryCodes(): Promise<StoryCode[]>; // Returns only story codes currently in use
  getAllStoryCodes(): Promise<StoryCode[]>; // Returns all story codes (used for admin purposes)
  getStoryCodesByGroup(groupId: number): Promise<StoryCode[]>;
  createStoryCode(storyCode: InsertStoryCode): Promise<StoryCode>;
  
  // Photos
  getPhotos(filters?: {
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
  }): Promise<PhotoWithDetails[]>;
  getPhoto(id: number): Promise<PhotoWithDetails | undefined>;
  createPhoto(photo: InsertPhoto): Promise<Photo>;
  updatePhoto(id: number, updates: Partial<Photo>): Promise<Photo>;
  deletePhoto(id: number): Promise<boolean>;
  
  // Duplicate detection
  findPhotoByHash(contentHash: string): Promise<Photo | undefined>;
  checkForDuplicate(contentHash: string): Promise<{ isDuplicate: boolean; existingPhoto?: Photo }>;
  
  // Tags
  getTags(): Promise<Tag[]>;
  getAllTags(): Promise<Tag[]>;
  getTagsByCategory(category: string): Promise<Tag[]>;
  createTag(tag: InsertTag): Promise<Tag>;
  
  // Photo Tags
  addPhotoTag(photoTag: InsertPhotoTag): Promise<PhotoTag>;
  removePhotoTag(photoId: number, tagId: number): Promise<boolean>;
  updatePhotoTagVerification(photoId: number, tagId: number, verified: boolean): Promise<boolean>;
  
  // Photo Story Codes
  addPhotoStoryCode(photoStoryCode: InsertPhotoStoryCode): Promise<PhotoStoryCode>;
  removePhotoStoryCode(photoId: number, storyCodeId: number): Promise<boolean>;
  getPhotoStoryCodes(photoId: number): Promise<StoryCode[]>;
  
  // Credit Authors
  getCreditAuthors(): Promise<CreditAuthor[]>;
  createCreditAuthor(creditAuthor: InsertCreditAuthor): Promise<CreditAuthor>;
  getOrCreateCreditAuthor(name: string): Promise<CreditAuthor>;
  addPhotoCreditAuthor(photoCreditAuthor: InsertPhotoCreditAuthor): Promise<PhotoCreditAuthor>;
  removePhotoCreditAuthor(photoId: number, creditAuthorId: number): Promise<boolean>;
  getPhotoCreditAuthors(photoId: number): Promise<CreditAuthor[]>;
  updatePhotoCreditLine(photoId: number, creditLine: string): Promise<void>;
  
  // Statistics
  getStatusCounts(): Promise<StatusCount[]>;
  getAiProcessingCounts(): Promise<{ pending: number; processing: number; completed: number; failed: number }>;
}

export class MemStorage implements IStorage {
  private groups: Map<number, Group>;
  private storyCodes: Map<number, StoryCode>;
  private photos: Map<number, Photo>;
  private tags: Map<number, Tag>;
  private photoTags: Map<number, PhotoTag>;
  private photoStoryCodes: Map<number, PhotoStoryCode>;
  private currentGroupId: number;
  private currentStoryCodeId: number;
  private currentPhotoId: number;
  private currentTagId: number;
  private currentPhotoTagId: number;
  private currentPhotoStoryCodeId: number;

  constructor() {
    this.magazines = new Map();
    this.storyCodes = new Map();
    this.photos = new Map();
    this.tags = new Map();
    this.photoTags = new Map();
    this.photoStoryCodes = new Map();
    this.currentMagazineId = 1;
    this.currentStoryCodeId = 1;
    this.currentPhotoId = 1;
    this.currentTagId = 1;
    this.currentPhotoTagId = 1;
    this.currentPhotoStoryCodeId = 1;
    
    this.initializeDefaultData();
  }

  private initializeDefaultData() {
    // Initialize magazines
    const defaultMagazines: InsertMagazine[] = [
      { name: "Aviation Weekly", code: "AVN", icon: "fas fa-plane", color: "#1976D2" },
      { name: "Boating Today", code: "BOT", icon: "fas fa-ship", color: "#4CAF50" },
      { name: "Astronomy Now", code: "ASY", icon: "fas fa-star", color: "#FF9800" },
    ];

    defaultMagazines.forEach(mag => {
      const magazine: Magazine = { ...mag, id: this.currentMagazineId++ };
      this.magazines.set(magazine.id, magazine);
    });

    // Initialize story codes
    const defaultStoryCodes: InsertStoryCode[] = [
      { code: "AVN-FL1025", title: "Flight Operations", magazineId: 1, status: "active" },
      { code: "AVN-CM2034", title: "Commercial Aviation", magazineId: 1, status: "active" },
      { code: "AVN-WS1201", title: "Workspace Technology", magazineId: 1, status: "active" },
      { code: "BOT-EQ0892", title: "Equipment Review", magazineId: 2, status: "active" },
      { code: "BOT-SP0445", title: "Speed Boats", magazineId: 2, status: "active" },
      { code: "ASY-EL1025", title: "Electronic Instruments", magazineId: 3, status: "active" },
      { code: "ASY-GL0789", title: "Galaxy Observations", magazineId: 3, status: "active" },
    ];

    defaultStoryCodes.forEach(sc => {
      const storyCode: StoryCode = { ...sc, id: this.currentStoryCodeId++ };
      this.storyCodes.set(storyCode.id, storyCode);
    });

    // Initialize tags
    const defaultTags: InsertTag[] = [
      // Aviation
      { name: "Aircraft", category: "aviation", isAiGenerated: false },
      { name: "Cockpit", category: "aviation", isAiGenerated: false },
      { name: "Avionics", category: "aviation", isAiGenerated: false },
      { name: "Flight", category: "aviation", isAiGenerated: false },
      { name: "Pilot", category: "aviation", isAiGenerated: false },
      
      // Boating
      { name: "Yacht", category: "boating", isAiGenerated: false },
      { name: "Speedboat", category: "boating", isAiGenerated: false },
      { name: "Sailing", category: "boating", isAiGenerated: false },
      { name: "Ocean", category: "boating", isAiGenerated: false },
      { name: "Water", category: "boating", isAiGenerated: false },
      
      // Astronomy
      { name: "Telescope", category: "astronomy", isAiGenerated: false },
      { name: "Stars", category: "astronomy", isAiGenerated: false },
      { name: "Galaxy", category: "astronomy", isAiGenerated: false },
      { name: "Night", category: "astronomy", isAiGenerated: false },
      { name: "Space", category: "astronomy", isAiGenerated: false },
      
      // General
      { name: "Workspace", category: "general", isAiGenerated: false },
      { name: "Computer", category: "general", isAiGenerated: false },
      { name: "Office", category: "general", isAiGenerated: false },
      { name: "Interface", category: "general", isAiGenerated: false },
      { name: "Software", category: "general", isAiGenerated: false },
    ];

    defaultTags.forEach(tag => {
      const newTag: Tag = { ...tag, id: this.currentTagId++ };
      this.tags.set(newTag.id, newTag);
    });
  }

  async getMagazines(): Promise<Magazine[]> {
    return Array.from(this.magazines.values());
  }

  async getMagazinesWithCounts(): Promise<MagazineWithCounts[]> {
    const magazines = await this.getMagazines();
    return magazines.map(mag => ({
      ...mag,
      photoCount: Array.from(this.photos.values()).filter(photo => {
        const storyCode = this.storyCodes.get(photo.storyCodeId || 0);
        return storyCode?.magazineId === mag.id;
      }).length
    }));
  }

  async createMagazine(magazine: InsertMagazine): Promise<Magazine> {
    const newMagazine: Magazine = { ...magazine, id: this.currentMagazineId++ };
    this.magazines.set(newMagazine.id, newMagazine);
    return newMagazine;
  }

  async getStoryCodes(): Promise<StoryCode[]> {
    // For MemStorage, just return all story codes since it's primarily for dev/testing
    return Array.from(this.storyCodes.values());
  }

  async getAllStoryCodes(): Promise<StoryCode[]> {
    return Array.from(this.storyCodes.values());
  }

  async getStoryCodesByMagazine(magazineId: number): Promise<StoryCode[]> {
    return Array.from(this.storyCodes.values()).filter(sc => sc.magazineId === magazineId);
  }

  async createStoryCode(storyCode: InsertStoryCode): Promise<StoryCode> {
    const newStoryCode: StoryCode = { ...storyCode, id: this.currentStoryCodeId++ };
    this.storyCodes.set(newStoryCode.id, newStoryCode);
    return newStoryCode;
  }

  async getPhotos(filters?: {
    magazineId?: number;
    storyCodeId?: number;
    status?: string;
    source?: string;
    aiProcessingStatus?: string;
    tagIds?: number[];
    search?: string;
  }): Promise<PhotoWithDetails[]> {
    let photos = Array.from(this.photos.values());

    if (filters) {
      if (filters.status) {
        photos = photos.filter(photo => photo.status === filters.status);
      }
      
      if (filters.storyCodeId) {
        photos = photos.filter(photo => photo.storyCodeId === filters.storyCodeId);
      }
      
      if (filters.magazineId) {
        photos = photos.filter(photo => {
          const storyCode = this.storyCodes.get(photo.storyCodeId || 0);
          return storyCode?.magazineId === filters.magazineId;
        });
      }
      
      if (filters.source) {
        photos = photos.filter(photo => photo.source === filters.source);
      }
      
      if (filters.aiProcessingStatus) {
        photos = photos.filter(photo => photo.aiProcessingStatus === filters.aiProcessingStatus);
      }
      
      if (filters.search) {
        const search = filters.search.toLowerCase();
        photos = photos.filter(photo => 
          photo.filename.toLowerCase().includes(search) ||
          photo.originalName.toLowerCase().includes(search)
        );
      }
    }

    return photos.map(photo => this.enrichPhotoWithDetails(photo));
  }

  async getPhoto(id: number): Promise<PhotoWithDetails | undefined> {
    const photo = this.photos.get(id);
    return photo ? this.enrichPhotoWithDetails(photo) : undefined;
  }

  private enrichPhotoWithDetails(photo: Photo): PhotoWithDetails {
    const storyCode = photo.storyCodeId ? this.storyCodes.get(photo.storyCodeId) : undefined;
    const magazine = storyCode ? this.magazines.get(storyCode.magazineId) : undefined;
    
    // Get multiple story codes for this photo
    const photoStoryCodeIds = Array.from(this.photoStoryCodes.values())
      .filter(psc => psc.photoId === photo.id)
      .map(psc => psc.storyCodeId);
    
    const storyCodes = photoStoryCodeIds.map(id => this.storyCodes.get(id)).filter(Boolean) as StoryCode[];
    
    const photoTagsForPhoto = Array.from(this.photoTags.values())
      .filter(pt => pt.photoId === photo.id);
    
    const tags = photoTagsForPhoto.map(pt => {
      const tag = this.tags.get(pt.tagId)!;
      return {
        ...tag,
        confidence: pt.confidence,
        verified: pt.verified
      };
    });

    return {
      ...photo,
      storyCode,
      storyCodes,
      magazine,
      tags
    };
  }

  async createPhoto(photo: InsertPhoto): Promise<Photo> {
    const newPhoto: Photo = { 
      ...photo, 
      id: this.currentPhotoId++,
      uploadedAt: new Date(),
      processedAt: null
    };
    this.photos.set(newPhoto.id, newPhoto);
    return newPhoto;
  }

  async updatePhoto(id: number, updates: Partial<Photo>): Promise<Photo> {
    const photo = this.photos.get(id);
    if (!photo) {
      throw new Error(`Photo with id ${id} not found`);
    }
    
    const updatedPhoto = { ...photo, ...updates };
    this.photos.set(id, updatedPhoto);
    return updatedPhoto;
  }

  async deletePhoto(id: number): Promise<boolean> {
    return this.photos.delete(id);
  }
  
  // Duplicate detection methods
  async findPhotoByHash(contentHash: string): Promise<Photo | undefined> {
    const photos = Array.from(this.photos.values());
    return photos.find(photo => photo.contentHash === contentHash);
  }
  
  async checkForDuplicate(contentHash: string): Promise<{ isDuplicate: boolean; existingPhoto?: Photo }> {
    const existingPhoto = await this.findPhotoByHash(contentHash);
    return {
      isDuplicate: !!existingPhoto,
      existingPhoto: existingPhoto
    };
  }

  async getTags(): Promise<Tag[]> {
    return Array.from(this.tags.values());
  }

  async getAllTags(): Promise<Tag[]> {
    return Array.from(this.tags.values());
  }

  async getTagsByCategory(category: string): Promise<Tag[]> {
    return Array.from(this.tags.values()).filter(tag => tag.category === category);
  }

  async createTag(tag: InsertTag): Promise<Tag> {
    const newTag: Tag = { ...tag, id: this.currentTagId++ };
    this.tags.set(newTag.id, newTag);
    return newTag;
  }

  async addPhotoTag(photoTag: InsertPhotoTag): Promise<PhotoTag> {
    const newPhotoTag: PhotoTag = { ...photoTag, id: this.currentPhotoTagId++ };
    this.photoTags.set(newPhotoTag.id, newPhotoTag);
    return newPhotoTag;
  }

  async removePhotoTag(photoId: number, tagId: number): Promise<boolean> {
    const photoTag = Array.from(this.photoTags.values())
      .find(pt => pt.photoId === photoId && pt.tagId === tagId);
    
    if (photoTag) {
      return this.photoTags.delete(photoTag.id);
    }
    return false;
  }

  async updatePhotoTagVerification(photoId: number, tagId: number, verified: boolean): Promise<boolean> {
    const photoTag = Array.from(this.photoTags.values())
      .find(pt => pt.photoId === photoId && pt.tagId === tagId);
    
    if (photoTag) {
      photoTag.verified = verified;
      this.photoTags.set(photoTag.id, photoTag);
      return true;
    }
    return false;
  }

  async getStatusCounts(): Promise<StatusCount[]> {
    const photos = Array.from(this.photos.values());
    const statusCounts = photos.reduce((acc, photo) => {
      acc[photo.status] = (acc[photo.status] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    const statusColors = {
      needs_review: "#FF9800",
      approved: "#4CAF50",
      rejected: "#F44336",
      trashed: "#6b7280"
    };

    return Object.entries(statusCounts).map(([status, count]) => ({
      status,
      count,
      color: statusColors[status as keyof typeof statusColors] || "#9E9E9E"
    }));
  }

  async getAiProcessingCounts(): Promise<{ pending: number; processing: number; completed: number; failed: number }> {
    const photos = Array.from(this.photos.values());
    const counts = photos.reduce((acc, photo) => {
      acc[photo.aiProcessingStatus as keyof typeof acc] = (acc[photo.aiProcessingStatus as keyof typeof acc] || 0) + 1;
      return acc;
    }, { pending: 0, processing: 0, completed: 0, failed: 0 });

    return counts;
  }

  async addPhotoStoryCode(photoStoryCode: InsertPhotoStoryCode): Promise<PhotoStoryCode> {
    const newPhotoStoryCode: PhotoStoryCode = { 
      ...photoStoryCode, 
      id: this.currentPhotoStoryCodeId++,
      createdAt: new Date(),
    };
    this.photoStoryCodes.set(newPhotoStoryCode.id, newPhotoStoryCode);
    return newPhotoStoryCode;
  }

  async removePhotoStoryCode(photoId: number, storyCodeId: number): Promise<boolean> {
    for (const [id, photoStoryCode] of this.photoStoryCodes.entries()) {
      if (photoStoryCode.photoId === photoId && photoStoryCode.storyCodeId === storyCodeId) {
        this.photoStoryCodes.delete(id);
        return true;
      }
    }
    return false;
  }

  async getPhotoStoryCodes(photoId: number): Promise<StoryCode[]> {
    const storyCodeIds = Array.from(this.photoStoryCodes.values())
      .filter(psc => psc.photoId === photoId)
      .map(psc => psc.storyCodeId);
    
    return storyCodeIds.map(id => this.storyCodes.get(id)).filter(Boolean) as StoryCode[];
  }
}

import { DatabaseStorage } from "./storage-db";

export const storage = new DatabaseStorage();

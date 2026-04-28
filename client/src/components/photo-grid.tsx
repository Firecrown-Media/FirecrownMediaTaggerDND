import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Grid, List, ChevronDown, ChevronsDown, Loader2, CheckSquare, X, Edit } from "lucide-react";
import PhotoCard from "./photo-card";
import type { PhotoWithDetails } from "@shared/schema";
import { useQuery } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { cn } from "@/lib/utils";

interface PhotoGridProps {
  photos: PhotoWithDetails[];
  onPhotoSelect: (photo: PhotoWithDetails, event?: React.MouseEvent) => void;
  selectedPhoto: PhotoWithDetails | null;
  selectedPhotos: PhotoWithDetails[];
  isMultiSelectMode: boolean;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onExitMultiSelect: () => void;
  onEnterMultiSelectMode?: () => void;
  onOpenBatchPanel?: () => void;
  onFilterChange: (filters: { storyCodeId?: number; tagId?: number }) => void;
  totalCount: number;
  currentCount: number;
  onSearchChange?: (search: string) => void;
  currentStoryCodeId?: number;
  currentTagSearch?: string;
  onLoadMore: () => void;
  onLoadAll: () => void;
  hasMore: boolean;
  isLoadingAll: boolean;
  isLoading?: boolean;
}

export default function PhotoGrid({ 
  photos, 
  onPhotoSelect, 
  selectedPhoto, 
  selectedPhotos,
  isMultiSelectMode,
  onSelectAll,
  onClearSelection,
  onExitMultiSelect,
  onEnterMultiSelectMode,
  onOpenBatchPanel,
  onFilterChange, 
  totalCount,
  currentCount,
  onSearchChange,
  currentStoryCodeId,
  currentTagSearch,
  onLoadMore,
  onLoadAll,
  hasMore,
  isLoadingAll,
  isLoading = false
}: PhotoGridProps) {
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [selectedStoryCodeId, setSelectedStoryCodeId] = useState<string>("all");
  const [selectedTagId, setSelectedTagId] = useState<string>("all");

  const { data: storyCodes } = useQuery({
    queryKey: ["/api/story-codes"],
    queryFn: async () => {
      const response = await fetch("/api/story-codes");
      if (!response.ok) throw new Error("Failed to fetch story codes");
      return response.json();
    },
  });

  const { data: tags } = useQuery({
    queryKey: ["/api/tags"],
    queryFn: async () => {
      const response = await fetch("/api/tags");
      if (!response.ok) throw new Error("Failed to fetch tags");
      return response.json();
    },
  });

  // Reset dropdown selections when filters change externally (like from search)
  useEffect(() => {
    if (currentStoryCodeId) {
      setSelectedStoryCodeId(currentStoryCodeId.toString());
    } else {
      setSelectedStoryCodeId("all");
    }
  }, [currentStoryCodeId]);

  useEffect(() => {
    // Reset tag dropdown when search changes externally (not from dropdown itself)
    if (!currentTagSearch || currentTagSearch === '""') {
      setSelectedTagId("all");
    } else if (currentTagSearch && currentTagSearch.includes("tag:") && tags) {
      // Try to find and maintain the selected tag in the dropdown
      try {
        const searchObj = JSON.parse(currentTagSearch);
        if (searchObj.tags && searchObj.tags.length > 0) {
          const tagName = searchObj.tags[0];
          const matchingTag = tags?.find((t: any) => t.name === tagName);
          if (matchingTag) {
            setSelectedTagId(matchingTag.id.toString());
          }
        }
      } catch (e) {
        // If parsing fails, reset to all
        setSelectedTagId("all");
      }
    }
  }, [currentTagSearch, tags]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Filters Bar */}
      <div className="bg-fc-surface border-b border-gray-200 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-4">
            <Select 
              value={selectedStoryCodeId}
              onValueChange={(value) => {
                setSelectedStoryCodeId(value);
                onFilterChange({ 
                  storyCodeId: value === "all" ? undefined : Number(value) 
                });
              }}>
              <SelectTrigger className="w-48">
                <SelectValue placeholder="All Story Codes" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Story Codes</SelectItem>
                {storyCodes?.map((code: any) => (
                  <SelectItem key={code.id} value={code.id.toString()}>
                    {code.code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            
            <Select 
              value={selectedTagId}
              onValueChange={(value) => {
                setSelectedTagId(value);
                if (value === "all") {
                  onFilterChange({ tagId: undefined });
                  // Clear search if it was a tag search
                  if (onSearchChange) {
                    onSearchChange("");
                  }
                } else {
                  // Use the search functionality for tag filtering
                  const tag = tags?.find((t: any) => t.id.toString() === value);
                  if (tag && onSearchChange) {
                    onSearchChange(`tag:${tag.name}`, true); // immediate = true to prevent dropdown reset
                  }
                }
              }}>
              <SelectTrigger className="w-40">
                <SelectValue placeholder="All Tags" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Tags</SelectItem>
                {tags?.map((tag: any) => (
                  <SelectItem key={tag.id} value={tag.id.toString()}>
                    {tag.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          
          <div className="flex items-center space-x-4">
            {/* Select Multiple Button */}
            <Button
              variant={isMultiSelectMode ? "default" : "outline"}
              size="sm"
              onClick={isMultiSelectMode ? onClearSelection : (onEnterMultiSelectMode || (() => {}))}
              className={cn(
                "flex items-center space-x-2",
                isMultiSelectMode && "bg-fc-blue"
              )}
              data-testid="button-select-multiple"
            >
              <CheckSquare size={16} />
              <span>{isMultiSelectMode ? "Exit Selection" : "Select Multiple"}</span>
            </Button>
            
            <div className="flex items-center space-x-2">
              <span className="text-sm text-gray-500">View:</span>
              <Button
                variant={viewMode === "grid" ? "default" : "outline"}
                size="sm"
                onClick={() => setViewMode("grid")}
                className={viewMode === "grid" ? "bg-fc-blue" : ""}
              >
                <Grid size={16} />
              </Button>
              <Button
                variant={viewMode === "list" ? "default" : "outline"}
                size="sm"
                onClick={() => setViewMode("list")}
                className={viewMode === "list" ? "bg-fc-blue" : ""}
              >
                <List size={16} />
              </Button>
              <span className="text-sm text-gray-500 ml-4">
                {isLoadingAll ? `Showing ${currentCount} of ${totalCount} photos` : `Showing ${currentCount} of ${totalCount} photos`}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Floating Action Toolbar - appears when photos are selected */}
      {selectedPhotos.length > 0 && (
        <div className="bg-fc-blue text-white px-6 py-3 shadow-lg border-b border-blue-600">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-4">
              <span className="font-medium" data-testid="text-selection-count">
                {selectedPhotos.length} photo{selectedPhotos.length !== 1 ? 's' : ''} selected
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={onSelectAll}
                className="text-white hover:bg-blue-600"
                data-testid="button-select-all-page"
              >
                Select All ({totalCount})
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onClearSelection}
                className="text-white hover:bg-blue-600"
                data-testid="button-clear-selection"
              >
                <X size={16} className="mr-1" />
                Clear Selection
              </Button>
            </div>
            <div>
              <Button
                variant="ghost"
                size="sm"
                onClick={onOpenBatchPanel}
                className="text-white hover:bg-blue-600 border border-white/30"
                data-testid="button-batch-edit"
              >
                <Edit size={16} className="mr-1" />
                Batch Edit
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Photo Grid */}
      <div className="flex-1 overflow-auto p-6 photo-grid-container focus:outline-none relative">
        {/* Overlay system removed - photos now update seamlessly */}
        
        {photos.length === 0 ? (
          <div className="flex items-center justify-center h-64">
            <div className="text-center">
              <div className="text-gray-400 text-6xl mb-4">📷</div>
              <h3 className="text-lg font-medium text-gray-900 mb-2">No photos found</h3>
              <p className="text-gray-500">Try adjusting your filters or upload some photos to get started.</p>
            </div>
          </div>
        ) : (
          <div className={
            viewMode === "grid" 
              ? "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6"
              : "space-y-4"
          }>
            {photos.map((photo) => (
              <PhotoCard
                key={photo.id}
                photo={photo}
                isSelected={selectedPhoto?.id === photo.id || selectedPhotos.some(p => p.id === photo.id)}
                isMultiSelected={selectedPhotos.some(p => p.id === photo.id)}
                onSelect={(event) => onPhotoSelect(photo, event)}
                viewMode={viewMode}
                onSearchChange={onSearchChange}
                isMultiSelectModeActive={isMultiSelectMode || selectedPhotos.length > 0}
              />
            ))}
          </div>
        )}
        
        {/* Pagination Controls with consistent height */}
        {photos.length > 0 && (hasMore || isLoading || (isLoadingAll && currentCount < totalCount)) && (
          <div className="mt-8 py-6 h-[64px] flex justify-center items-center relative">
            {!isLoading ? (
              <div className="flex items-center space-x-4">
                <Button 
                  onClick={onLoadMore}
                  variant="outline"
                  className="flex items-center space-x-2 h-10"
                >
                  <ChevronDown size={16} />
                  <span>Load More</span>
                </Button>
                
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="outline" className="flex items-center space-x-2 h-10">
                      <ChevronsDown size={16} />
                      <span>Load All</span>
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Load All Photos?</AlertDialogTitle>
                      <AlertDialogDescription>
                        {totalCount > 100 ? (
                          <>
                            This will load all {totalCount} photos at once, which may take some time and could affect performance. 
                            Are you sure you want to continue?
                          </>
                        ) : (
                          <>
                            This will load all {totalCount} photos at once. Continue?
                          </>
                        )}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction onClick={onLoadAll}>
                        Load All {totalCount} Photos
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            ) : (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="flex items-center space-x-2 text-sm text-gray-600">
                  <Loader2 className="animate-spin" size={16} />
                  <span>Loading...</span>
                </div>
              </div>
            )}
          </div>
        )}
        
        {/* Footer - appears after all photos */}
        {photos.length > 0 && (
          <div className="mt-12 py-8 border-t border-gray-200">
            <div className="text-center">
              <p className="text-sm text-gray-500">
                Developed by Mark Zastrow, Mitchell Horner, and Wayne Fullam, 2025
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

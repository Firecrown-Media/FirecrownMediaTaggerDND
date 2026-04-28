import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import TopNavigation from "@/components/top-navigation";
import Sidebar from "@/components/sidebar";
import PhotoGrid from "@/components/photo-grid";
import PhotoDetailPanel from "@/components/photo-detail-panel";
import BatchPhotoDetailPanel from "@/components/batch-photo-detail-panel";
import UploadModal from "@/components/upload-modal";
import DriveSetupModal from "@/components/drive-setup-modal";
import OAuthHealthDashboard from "@/components/oauth-health-dashboard";
import { FileSyncPanel } from "@/components/file-sync-panel";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import type { PhotoWithDetails } from "@shared/schema";

export default function Dashboard() {
  const queryClient = useQueryClient();
  const [selectedPhoto, setSelectedPhoto] = useState<PhotoWithDetails | null>(null);
  const [selectedPhotos, setSelectedPhotos] = useState<PhotoWithDetails[]>([]);
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
  const [showBatchPanel, setShowBatchPanel] = useState(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isDriveSetupModalOpen, setIsDriveSetupModalOpen] = useState(false);
  const [currentView, setCurrentView] = useState<'photos' | 'oauth-health' | 'file-sync'>('photos');
  const [filters, setFilters] = useState({
    groupId: undefined as number | undefined,
    storyCodeId: undefined as number | undefined,
    status: undefined as string | undefined,
    aiProcessingStatus: undefined as string | undefined,
    favored: undefined as boolean | undefined,
    search: "",
  });
  
  const [pagination, setPagination] = useState({
    limit: 24,
    offset: 0,
    loadAll: false,
  });
  
  const [cumulativePhotos, setCumulativePhotos] = useState<PhotoWithDetails[]>([]);
  const [preservedTotalCount, setPreservedTotalCount] = useState<number>(0);
  const [displayPhotos, setDisplayPhotos] = useState<PhotoWithDetails[]>([]);
  const [displayTotalCount, setDisplayTotalCount] = useState(0);
  const [isPaginationLoading, setIsPaginationLoading] = useState(false);
  
  const [searchInput, setSearchInput] = useState("");
  const debounceTimer = useRef<NodeJS.Timeout | null>(null);

  // Parse search input for prefixed searches
  const parseSearchInput = (input: string) => {
    const searchTerms = {
      tags: [] as string[],
      stories: [] as string[],
      files: [] as string[],
      credits: [] as string[],
      general: [] as string[]
    };

    if (!input.trim()) return searchTerms;

    // Handle quoted strings to support multi-word prefixed terms
    // For backward compatibility, also handle unquoted multi-word terms
    const text = input.trim();
    
    // First, find all quoted strings and replace them temporarily
    const quotes = [];
    let quotedText = text.replace(/"([^"]+)"/g, (match, content) => {
      quotes.push(content);
      return `__QUOTE_${quotes.length - 1}__`;
    });
    
    // Process the text to extract prefixed terms
    const prefixTypes = [
      { prefix: 'tag:', array: searchTerms.tags },
      { prefix: 'story:', array: searchTerms.stories },
      { prefix: 'file:', array: searchTerms.files },
      { prefix: 'credit:', array: searchTerms.credits }
    ];
    
    let remainingText = quotedText;
    
    // Extract prefixed terms first
    for (const { prefix, array } of prefixTypes) {
      const regex = new RegExp(`${prefix.replace(':', '\\:')}(\\S+(?:\\s+\\S+)*?)(?=\\s+(?:tag:|story:|file:|credit:)|$)`, 'g');
      let match;
      
      while ((match = regex.exec(remainingText)) !== null) {
        let value = match[1].trim();
        
        // Restore quotes
        value = value.replace(/__QUOTE_(\d+)__/g, (_, index) => quotes[parseInt(index)]);
        
        if (value) {
          array.push(value);
        }
      }
      
      // Remove processed prefixed terms
      remainingText = remainingText.replace(regex, '').trim();
    }
    
    // Process remaining text as general terms
    if (remainingText) {
      const generalTerms = remainingText
        .split(/\s+/)
        .filter(term => term.trim())
        .map(term => term.replace(/__QUOTE_(\d+)__/g, (_, index) => quotes[parseInt(index)]));
      
      searchTerms.general.push(...generalTerms);
    }
    
    return searchTerms;
  };

  // Handle search submission (Enter key or manual trigger)
  const handleSearchSubmit = () => {
    handleSearchChange(searchInput, true); // Use immediate = true for consistent overlay behavior
  };

  // Reset cache when aiProcessingStatus filter changes to ensure fresh data
  useEffect(() => {
    if (filters.aiProcessingStatus === 'failed') {
      queryClient.removeQueries({ 
        queryKey: ["/api/photos"]
      });
    }
  }, [filters.aiProcessingStatus, queryClient]);

  // Use enabled: false to prevent automatic refetching and manage it manually
  const { data: photosResponse, isLoading, error, refetch } = useQuery({
    queryKey: ["/api/photos", filters.groupId, filters.storyCodeId, filters.status, filters.aiProcessingStatus, filters.favored, filters.search, pagination],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filters.groupId) params.append("groupId", filters.groupId.toString());
      if (filters.storyCodeId) params.append("storyCodeId", filters.storyCodeId.toString());
      if (filters.status) params.append("status", filters.status);
      if (filters.aiProcessingStatus) params.append("aiProcessingStatus", filters.aiProcessingStatus);
      if (filters.favored !== undefined) params.append("favored", filters.favored.toString());
      if (filters.search && filters.search.trim()) params.append("search", filters.search.trim());
      
      // Add pagination parameters only if not loading all
      if (!pagination.loadAll) {
        params.append('limit', pagination.limit.toString());
        params.append('offset', pagination.offset.toString());
      }
      
      const response = await fetch(`/api/photos?${params}`);
      if (!response.ok) throw new Error("Failed to fetch photos");
      return response.json();
    },
    staleTime: 1000, // Reduced stale time to ensure fresh data
    refetchOnWindowFocus: false, // Prevent focus-based refreshes
    retry: 2, // Retry failed queries
    retryDelay: 500, // Wait 500ms between retries
  });

  // Extract photos and total count from response
  const newPhotos = photosResponse?.data || [];
  const totalCountFromResponse = photosResponse?.totalCount || 0;

  // Update cumulative photos and preserved total count when new data arrives
  useEffect(() => {
    // Only update when we actually have a response (not during loading) and no error
    if (photosResponse && !error) {
      if (pagination.offset === 0) {
        // First load (including filter/search changes) - replace everything and update total count
        setCumulativePhotos(newPhotos);
        setPreservedTotalCount(totalCountFromResponse);
      } else if (newPhotos && newPhotos.length > 0) {
        // Load more or load all - append new photos to existing ones
        setCumulativePhotos(prev => {
          const existingIds = new Set(prev.map(p => p.id));
          const uniqueNewPhotos = newPhotos.filter((p: PhotoWithDetails) => !existingIds.has(p.id));
          return [...prev, ...uniqueNewPhotos];
        });
        // Update total count for load all, preserve for load more
        if (pagination.loadAll) {
          setPreservedTotalCount(totalCountFromResponse);
        }
      }
    }
  }, [photosResponse, newPhotos.length, pagination.offset, pagination.loadAll, totalCountFromResponse, error]);

  // Update display photos directly
  useEffect(() => {
    setDisplayPhotos(cumulativePhotos);
    setDisplayTotalCount(preservedTotalCount);
  }, [cumulativePhotos, preservedTotalCount]);

  // Reset pagination when filters change
  useEffect(() => {
    setPagination({ limit: 24, offset: 0, loadAll: false });
  }, [filters.groupId, filters.storyCodeId, filters.status, filters.aiProcessingStatus, filters.favored, filters.search]);

  // Clear pagination loading state when data is loaded
  useEffect(() => {
    if (!isLoading && photosResponse) {
      setIsPaginationLoading(false);
    }
  }, [isLoading, photosResponse]);

  // Use display photos for rendering (preserves photos during filter loading)
  const photos = displayPhotos;
  const totalCount = displayTotalCount;

  const handlePhotoSelect = (photo: PhotoWithDetails, event?: React.MouseEvent) => {
    if (event?.shiftKey || isMultiSelectMode) {
      handleMultiSelect(photo, event);
    } else {
      // Single select mode
      setSelectedPhoto(photo);
      setSelectedPhotos([]);
      setIsMultiSelectMode(false);
    }
  };

  const handleMultiSelect = (photo: PhotoWithDetails, event?: React.MouseEvent) => {
    if (event?.shiftKey && (selectedPhotos.length > 0 || selectedPhoto)) {
      // Shift-click: select range from anchor photo to clicked photo
      const anchorPhoto = selectedPhotos.length > 0 
        ? selectedPhotos[selectedPhotos.length - 1] 
        : selectedPhoto;
      
      if (anchorPhoto) {
        const currentPhotoIndex = photos.findIndex(p => p.id === photo.id);
        const anchorIndex = photos.findIndex(p => p.id === anchorPhoto.id);
        
        if (currentPhotoIndex !== -1 && anchorIndex !== -1) {
          const start = Math.min(currentPhotoIndex, anchorIndex);
          const end = Math.max(currentPhotoIndex, anchorIndex);
          const rangePhotos = photos.slice(start, end + 1);
          
          if (selectedPhotos.length > 0) {
            // Add range to existing selection (avoiding duplicates)
            const currentIds = new Set(selectedPhotos.map(p => p.id));
            const newPhotos = rangePhotos.filter(p => !currentIds.has(p.id));
            setSelectedPhotos(prev => [...prev, ...newPhotos]);
          } else {
            // First multi-selection from single photo
            setSelectedPhotos(rangePhotos);
          }
          setSelectedPhoto(null);
          setIsMultiSelectMode(true);
        }
      }
    } else if (event?.ctrlKey || event?.metaKey || isMultiSelectMode) {
      // Ctrl/Cmd-click or multi-select mode: toggle individual photo
      const isAlreadySelected = selectedPhotos.some(p => p.id === photo.id);
      if (isAlreadySelected) {
        setSelectedPhotos(prev => prev.filter(p => p.id !== photo.id));
      } else {
        setSelectedPhotos(prev => [...prev, photo]);
      }
      setSelectedPhoto(null); // Ensure detail panel stays closed in multi-select mode
      setIsMultiSelectMode(true);
    } else {
      // First multi-selection: start multi-select mode
      setSelectedPhotos([photo]);
      setSelectedPhoto(null);
      setIsMultiSelectMode(true);
    }
  };

  const handleSelectAll = () => {
    setSelectedPhotos([...photos]);
    setSelectedPhoto(null);
    setIsMultiSelectMode(true);
  };

  const handleClearSelection = () => {
    setSelectedPhotos([]);
    setIsMultiSelectMode(false);
    setShowBatchPanel(false);
  };
  
  const handleEnterMultiSelectMode = () => {
    setIsMultiSelectMode(true);
    setSelectedPhoto(null); // Clear single photo selection
    setShowBatchPanel(false);
  };

  const handleExitMultiSelect = () => {
    if (selectedPhotos.length === 1) {
      setSelectedPhoto(selectedPhotos[0]);
    }
    setSelectedPhotos([]);
    setIsMultiSelectMode(false);
    setShowBatchPanel(false);
  };

  const handleOpenBatchPanel = () => {
    setShowBatchPanel(true);
  };

  // Keyboard shortcuts for multi-selection
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Check if focus is on a text input field
      const target = e.target as HTMLElement;
      const isTextInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.contentEditable === 'true';
      
      // Ctrl+A or Cmd+A to select all photos (only if not focused on text input)
      if ((e.ctrlKey || e.metaKey) && e.key === 'a' && photos.length > 0 && !isTextInput) {
        e.preventDefault();
        handleSelectAll();
      }
      
      // Escape to clear selection (only if not focused on text input)
      if (e.key === 'Escape' && !isTextInput) {
        if (isMultiSelectMode) {
          handleClearSelection();
        } else if (selectedPhoto) {
          setSelectedPhoto(null);
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [photos, isMultiSelectMode, selectedPhoto]);

  const handlePhotoUpdate = (updatedPhoto: PhotoWithDetails) => {
    // Store the current photo index before updating
    const currentPhotos = photos || [];
    const currentPhotoIndex = currentPhotos.findIndex(p => p.id === updatedPhoto.id);
    
    setSelectedPhoto(updatedPhoto);
    
    // Check if the photo will be filtered out after the update
    const shouldPhotoBeFiltered = () => {
      // Check status filter
      if (filters.status && updatedPhoto.status !== filters.status) {
        return true;
      }
      
      // Check group filter
      if (filters.groupId && updatedPhoto.groupId !== filters.groupId) {
        return true;
      }
      
      // Add other filter checks as needed
      return false;
    };
    
    // If the photo should be filtered out, select the next one
    if (shouldPhotoBeFiltered() && currentPhotos.length > 1) {
      setTimeout(() => {
        const remainingPhotos = currentPhotos.filter(p => p.id !== updatedPhoto.id);
        
        if (remainingPhotos.length > 0) {
          // Try to select the photo at the same index, or the previous one if at the end
          let nextIndex = currentPhotoIndex;
          if (nextIndex >= remainingPhotos.length) {
            nextIndex = remainingPhotos.length - 1;
          }
          
          setSelectedPhoto(remainingPhotos[nextIndex]);
        } else {
          setSelectedPhoto(null);
        }
      }, 200); // Give time for the query to update
    }
  };

  // Effect to handle automatic photo selection when the current photo disappears from filtered results
  useEffect(() => {
    if (selectedPhoto && photos) {
      const selectedPhotoStillVisible = photos.some(p => p.id === selectedPhoto.id);
      
      if (!selectedPhotoStillVisible) {
        // The selected photo is no longer in the filtered results
        if (photos.length > 0) {
          setSelectedPhoto(photos[0]); // Select the first available photo
        } else {
          setSelectedPhoto(null); // No photos available
        }
      }
    }
  }, [photos, selectedPhoto]);

  const handleFilterChange = (newFilters: Partial<typeof filters>) => {
    setFilters(prev => ({ ...prev, ...newFilters }));
    
    // Clear any stale cache when filters change to ensure fresh data
    queryClient.removeQueries({ 
      queryKey: ["/api/photos"]
    });
    // Note: Reset logic moved to useEffect to handle all filter changes uniformly
  };

  const handleLoadMore = () => {
    setIsPaginationLoading(true);
    setPagination(prev => ({
      ...prev,
      offset: prev.offset + prev.limit
    }));
  };

  const handleLoadAll = () => {
    setIsPaginationLoading(true);
    setPagination(prev => ({
      ...prev,
      loadAll: true
    }));
  };

  const handleViewChange = (view: 'photos' | 'oauth-health' | 'file-sync') => {
    setCurrentView(view);
    if (view !== 'photos') {
      setSelectedPhoto(null); // Clear photo selection when switching views
    }
  };

  const handleSearchChange = useCallback((search: string, immediate: boolean = false) => {
    setSearchInput(search);
    
    // Clear any existing debounce timer
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
    
    // Handle empty search - clear filters smoothly
    if (!search.trim()) {
      setPagination({ limit: 24, offset: 0, loadAll: false });
      setFilters(prev => ({ ...prev, search: "" }));
      return;
    }
    
    const executeSearch = () => {
      const parsedSearch = parseSearchInput(search);
      const newSearchString = JSON.stringify(parsedSearch);
      
      // Only reset state if the search is actually different
      setFilters(prev => {
        const isSearchChanging = prev.search !== newSearchString;
        if (isSearchChanging) {
          // Reset pagination for all searches - preserve photos for smooth updates
          setPagination({ limit: 24, offset: 0, loadAll: false });
        }
        return { 
          ...prev, 
          search: newSearchString
        };
      });
    };
    
    if (immediate) {
      // Immediate execution for programmatic calls (tag/author clicks)
      executeSearch();
    } else {
      // Debounced execution for manual typing
      debounceTimer.current = setTimeout(executeSearch, 500);
    }
  }, [queryClient]);

  const handleSearchKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSearchSubmit();
    }
  }, [handleSearchSubmit]);

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
      }
    };
  }, []);





  // Only show full skeleton loading on initial load (when there are no cumulative photos)
  if (isLoading && cumulativePhotos.length === 0) {
    return (
      <div className="h-screen bg-fc-bg">
        <div className="h-16 bg-fc-surface border-b border-gray-200">
          <Skeleton className="h-full w-full" />
        </div>
        <div className="flex h-[calc(100vh-4rem)]">
          <div className="w-64 bg-fc-surface border-r border-gray-200">
            <Skeleton className="h-full w-full" />
          </div>
          <div className="flex-1 p-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="h-80 w-full" />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen bg-fc-bg font-inter overflow-hidden relative">
      <TopNavigation 
        onUploadClick={() => setIsUploadModalOpen(true)}
        onDriveSetupClick={() => setIsDriveSetupModalOpen(true)}
        onSearchChange={handleSearchChange}
        onSearchKeyDown={handleSearchKeyDown}
        searchValue={searchInput}
      />
      
      <div className="flex h-[calc(100vh-4.5rem)] overflow-hidden">
        <Sidebar 
          onFilterChange={handleFilterChange}
          currentFilters={filters}
          onViewChange={handleViewChange}
          currentView={currentView}
        />
        
        <div className="flex-1 flex overflow-hidden">
          {currentView === 'photos' ? (
            <>
              <PhotoGrid 
                photos={photos || []}
                onPhotoSelect={handlePhotoSelect}
                selectedPhoto={selectedPhoto}
                selectedPhotos={selectedPhotos}
                isMultiSelectMode={isMultiSelectMode}
                onSelectAll={handleSelectAll}
                onClearSelection={handleClearSelection}
                onExitMultiSelect={handleExitMultiSelect}
                onEnterMultiSelectMode={handleEnterMultiSelectMode}
                onOpenBatchPanel={handleOpenBatchPanel}
                onFilterChange={handleFilterChange}
                totalCount={totalCount}
                currentCount={photos?.length || 0}
                onSearchChange={handleSearchChange}
                currentStoryCodeId={filters.storyCodeId}
                currentTagSearch={filters.search}
                onLoadMore={handleLoadMore}
                onLoadAll={handleLoadAll}
                hasMore={!pagination.loadAll && (photos?.length || 0) < totalCount}
                isLoadingAll={pagination.loadAll}
                isLoading={isPaginationLoading} // Only show pagination loading for Load More/Load All
              />
              
              {selectedPhoto && !isMultiSelectMode && (
                <div className="w-96 h-full">
                  <PhotoDetailPanel 
                    photo={selectedPhoto}
                    onClose={() => setSelectedPhoto(null)}
                    onPhotoUpdate={handlePhotoUpdate}
                    onSearchChange={handleSearchChange}
                  />
                </div>
              )}
              
              {showBatchPanel && isMultiSelectMode && selectedPhotos.length > 0 && (
                <div className="w-96 h-full">
                  <BatchPhotoDetailPanel 
                    selectedPhotos={selectedPhotos}
                    onClose={() => setShowBatchPanel(false)}
                    onPhotoUpdate={handlePhotoUpdate}
                    onSearchChange={handleSearchChange}
                    onExitMultiSelect={handleExitMultiSelect}
                  />
                </div>
              )}
            </>
          ) : currentView === 'oauth-health' ? (
            <div className="flex-1 p-6 overflow-auto">
              <OAuthHealthDashboard />
            </div>
          ) : currentView === 'file-sync' ? (
            <div className="flex-1 p-6 overflow-auto flex justify-center items-start pt-8">
              <FileSyncPanel />
            </div>
          ) : null}
        </div>
      </div>



      <UploadModal 
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
      />
      
      <DriveSetupModal 
        isOpen={isDriveSetupModalOpen}
        onClose={() => setIsDriveSetupModalOpen(false)}
      />
    </div>
  );
}

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Heart, Mail, Clock, Upload, Bot, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PhotoWithDetails } from "@shared/schema";
import { formatDistanceToNow } from "date-fns";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import CreditAuthors from "@/components/credit-authors";
import { useState, useCallback, memo } from "react";

// Global cache to track which images have been loaded
const loadedImages = new Set<string>();

// Optimized image component that prevents reloading
const CachedImage = memo(({ 
  src, 
  alt, 
  className 
}: { 
  src: string; 
  alt: string; 
  className: string;
}) => {
  const [isLoaded, setIsLoaded] = useState(loadedImages.has(src));
  const [hasError, setHasError] = useState(false);

  const handleLoad = useCallback(() => {
    loadedImages.add(src);
    setIsLoaded(true);
  }, [src]);

  const handleError = useCallback(() => {
    setHasError(true);
  }, []);

  return (
    <div className={cn("relative", className)}>
      {!isLoaded && !hasError && (
        <div className={cn("absolute inset-0 bg-gray-200 animate-pulse", className)} />
      )}
      {hasError ? (
        <div className={cn("flex items-center justify-center bg-gray-100 text-gray-400", className)}>
          <span className="text-xs">Failed to load</span>
        </div>
      ) : (
        <img 
          src={src} 
          alt={alt}
          className={cn(className, !isLoaded && "opacity-0")}
          loading="lazy"
          decoding="async"
          onLoad={handleLoad}
          onError={handleError}
          style={{ 
            contentVisibility: 'auto',
          }}
        />
      )}
    </div>
  );
});

CachedImage.displayName = 'CachedImage';

interface PhotoCardProps {
  photo: PhotoWithDetails;
  isSelected: boolean;
  isMultiSelected?: boolean;
  onSelect: (event?: React.MouseEvent) => void;
  viewMode: "grid" | "list";
  onSearchChange?: (search: string, immediate?: boolean) => void;
  isMultiSelectModeActive?: boolean;
}

function PhotoCardComponent({ photo, isSelected, isMultiSelected = false, onSelect, viewMode, onSearchChange, isMultiSelectModeActive = false }: PhotoCardProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const favoriteMutation = useMutation({
    mutationFn: async (photoId: number) => {
      const response = await fetch(`/api/photos/${photoId}/favorite`, {
        method: 'POST',
      });
      if (!response.ok) throw new Error('Failed to toggle favorite');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/favorites/count'] });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update favorite status",
        variant: "destructive",
      });
    },
  });

  const handleFavoriteClick = (e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent photo selection
    favoriteMutation.mutate(photo.id);
  };

  const handleCreditAuthorClick = (authorName: string, immediate = true) => {
    onSearchChange && onSearchChange(`credit:${authorName}`, immediate);
  };
  const getStatusColor = (status: string) => {
    switch (status) {
      case "needs_review": return "bg-fc-orange";
      case "in_progress": return "bg-blue-500";
      case "approved": return "bg-fc-green";
      case "rejected": return "bg-red-500";
      default: return "bg-gray-500";
    }
  };

  const getStatusText = (status: string) => {
    switch (status) {
      case "needs_review": return "Needs Review";
      case "in_progress": return "In Progress";
      case "approved": return "Approved";
      case "rejected": return "Rejected";
      default: return status;
    }
  };

  const getSourceIcon = (source: string) => {
    switch (source) {
      case "email_import": return <Mail size={12} />;
      case "eml_import": return <Mail size={12} />;
      case "manual_upload": return <Upload size={12} />;
      case "ai_processing": return <Bot size={12} />;
      default: return <Clock size={12} />;
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  };

  // Use actual thumbnail URL from the photo data
  const imageUrl = `/api/photos/${photo.id}/thumbnail`;

  if (viewMode === "list") {
    return (
      <div 
        className={cn(
          "bg-fc-surface rounded-lg shadow-sm border border-gray-200 p-4 cursor-pointer transition-all",
          isSelected && "ring-2 ring-fc-blue",
          "hover:shadow-md"
        )}
        onClick={(e) => onSelect(e)}
      >
        <div className="flex items-center space-x-4">
          <div className="relative">
            <CachedImage 
              src={imageUrl} 
              alt={photo.originalName}
              className="w-20 h-20 object-cover rounded-lg"
            />
            <div className="absolute top-1 left-1">
              <Badge className={cn("text-xs text-white", getStatusColor(photo.status))}>
                {getStatusText(photo.status)}
              </Badge>
            </div>
          </div>
          
          <div className="flex-1">
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-sm font-medium text-fc-dark">{photo.originalName}</h4>
              <div className="flex items-center space-x-2">
                {photo.storyCodes && photo.storyCodes.length > 0 && (
                  <div className="flex gap-1">
                    {photo.storyCodes.slice(0, 2).map((storyCode) => (
                      <Badge 
                        key={storyCode.id} 
                        variant="outline" 
                        className="text-xs font-mono text-fc-blue cursor-pointer hover:bg-blue-50 transition-colors"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSearchChange && onSearchChange(`story:${storyCode.code}`);
                        }}
                        title="Click to search for this story code"
                      >
                        {storyCode.code}
                      </Badge>
                    ))}
                    {photo.storyCodes.length > 2 && (
                      <Badge variant="outline" className="text-xs font-mono text-gray-500">
                        +{photo.storyCodes.length - 2}
                      </Badge>
                    )}
                  </div>
                )}
                <span className="text-xs text-gray-500">{formatFileSize(photo.size)}</span>
              </div>
            </div>
            
            <div className="flex items-center justify-between">
              <div className="flex flex-wrap gap-1">
                {photo.tags.slice(0, 3).map((tag) => (
                  <Badge 
                    key={tag.id} 
                    variant="secondary" 
                    className="text-xs cursor-pointer hover:bg-gray-200 transition-colors"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSearchChange && onSearchChange(`tag:${tag.name}`, true);
                    }}
                    title="Click to search for this tag"
                  >
                    {tag.name}
                  </Badge>
                ))}
                {photo.tags.length > 3 && (
                  <Badge variant="secondary" className="text-xs">
                    +{photo.tags.length - 3} more
                  </Badge>
                )}
              </div>
              
              <div className="text-right">
                <div className="text-xs mb-1">
                  <CreditAuthors 
                    creditAuthors={photo.creditAuthors}
                    creditLine={photo.creditLine}
                    onAuthorClick={handleCreditAuthorClick}
                  />
                </div>
                <div className="flex items-center justify-end space-x-1 text-xs text-gray-500">
                  <Clock size={12} />
                  <span>{photo.uploadedAt && formatDistanceToNow(new Date(photo.uploadedAt), { addSuffix: true })}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div 
      className={cn(
        "bg-fc-surface rounded-xl shadow-sm border border-gray-200 overflow-hidden cursor-pointer transition-all",
        isSelected && "ring-2 ring-fc-blue",
        "hover:shadow-md"
      )}
      onClick={(e) => onSelect(e)}
    >
      <div className="relative">
        <CachedImage 
          src={imageUrl} 
          alt={photo.originalName}
          className="w-full h-48 object-cover"
        />
        
        {/* Checkbox for multi-select mode */}
        {isMultiSelectModeActive && (
          <div 
            className="absolute top-2 left-2 z-10"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(e);
            }}
          >
            <div className={cn(
              "w-6 h-6 rounded border-2 flex items-center justify-center transition-all cursor-pointer",
              isMultiSelected 
                ? "bg-fc-blue border-fc-blue" 
                : "bg-white bg-opacity-80 border-gray-300 hover:border-fc-blue"
            )}>
              {isMultiSelected && <Check size={14} className="text-white" />}
            </div>
          </div>
        )}
        
        {/* Status badge - moved slightly right when checkbox is visible */}
        <div className={cn("absolute top-2", isMultiSelectModeActive ? "left-10" : "left-2")}>
          <Badge className={cn("text-xs text-white", getStatusColor(photo.status))}>
            {getStatusText(photo.status)}
          </Badge>
        </div>
        
        <div className="absolute top-2 right-2">
          <Button
            variant="ghost"
            size="sm"
            className="w-6 h-6 bg-white bg-opacity-80 rounded-full p-0 hover:bg-opacity-100"
            onClick={handleFavoriteClick}
            disabled={favoriteMutation.isPending}
          >
            <Heart 
              size={12} 
              className={cn(
                "transition-colors",
                photo.favored 
                  ? "text-red-500 fill-red-500" 
                  : "text-gray-400 hover:text-red-400"
              )} 
            />
          </Button>
        </div>
      </div>
      
      <div className="p-4">
        <div className="flex items-center justify-between mb-2">
          {photo.storyCodes && photo.storyCodes.length > 0 && (
            <div className="flex gap-1">
              <Badge 
                variant="outline" 
                className="text-xs font-mono text-fc-blue bg-blue-50 cursor-pointer hover:bg-blue-100 transition-colors"
                onClick={(e) => {
                  e.stopPropagation();
                  onSearchChange && onSearchChange(`story:${photo.storyCodes[0].code}`);
                }}
                title="Click to search for this story code"
              >
                {photo.storyCodes[0].code}
              </Badge>
              {photo.storyCodes.length > 1 && (
                <Badge variant="outline" className="text-xs font-mono text-gray-500 bg-gray-50">
                  +{photo.storyCodes.length - 1}
                </Badge>
              )}
            </div>
          )}
          <span className="text-xs text-gray-500">{formatFileSize(photo.size)}</span>
        </div>
        
        <h4 className="text-sm font-medium text-fc-dark mb-2 truncate">{photo.originalName}</h4>
        
        <div className="flex flex-wrap gap-1 mb-3">
          {photo.tags.slice(0, 3).map((tag) => (
            <Badge 
              key={tag.id} 
              variant="secondary" 
              className="text-xs cursor-pointer hover:bg-gray-200 transition-colors"
              onClick={(e) => {
                e.stopPropagation();
                onSearchChange && onSearchChange(`tag:${tag.name}`, true);
              }}
              title="Click to search for this tag"
            >
              {tag.name}
            </Badge>
          ))}
          {photo.tags.length > 3 && (
            <Badge variant="secondary" className="text-xs">
              +{photo.tags.length - 3}
            </Badge>
          )}
        </div>
        
        <div className="text-xs text-gray-500">
          <div className="mb-1">
            <CreditAuthors 
              creditAuthors={photo.creditAuthors}
              creditLine={photo.creditLine}
              onAuthorClick={handleCreditAuthorClick}
            />
          </div>
          <div className="flex items-center space-x-1">
            <Clock size={12} />
            <span>{photo.uploadedAt && formatDistanceToNow(new Date(photo.uploadedAt), { addSuffix: true })}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// Memoize the component to prevent unnecessary re-renders
const PhotoCard = memo(PhotoCardComponent, (prevProps, nextProps) => {
  return (
    prevProps.photo.id === nextProps.photo.id &&
    prevProps.photo.status === nextProps.photo.status &&
    prevProps.photo.favored === nextProps.photo.favored &&
    prevProps.isSelected === nextProps.isSelected &&
    prevProps.isMultiSelected === nextProps.isMultiSelected &&
    prevProps.viewMode === nextProps.viewMode &&
    prevProps.isMultiSelectModeActive === nextProps.isMultiSelectModeActive
  );
});

export default PhotoCard;

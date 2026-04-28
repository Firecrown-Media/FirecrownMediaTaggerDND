import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { X, Check, Plus, Download, Trash2, RotateCcw, Copy, Edit, RefreshCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PhotoWithDetails } from "@shared/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import CreditAuthors from "@/components/credit-authors";

interface PhotoDetailPanelProps {
  photo: PhotoWithDetails;
  onClose: () => void;
  onPhotoUpdate: (photo: PhotoWithDetails) => void;
  onSearchChange?: (search: string, immediate?: boolean) => void;
}

export default function PhotoDetailPanel({ photo, onClose, onPhotoUpdate, onSearchChange }: PhotoDetailPanelProps) {
  const [newTag, setNewTag] = useState("");
  const [showCreateStoryCode, setShowCreateStoryCode] = useState(false);
  const [newStoryCode, setNewStoryCode] = useState("");
  const [newStoryTitle, setNewStoryTitle] = useState("");
  const [tempCreditLine, setTempCreditLine] = useState(""); // Only for edit mode
  const [isEditingCreditLine, setIsEditingCreditLine] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Fetch current photo data to ensure we always have latest credit line
  const { data: currentPhotoData } = useQuery({
    queryKey: ["/api/photos", photo.id],
    queryFn: async () => {
      const response = await fetch(`/api/photos/${photo.id}`);
      if (!response.ok) throw new Error("Failed to fetch photo");
      return response.json() as Promise<PhotoWithDetails>;
    },
    // Only refetch when explicitly invalidated (no auto-polling)
  });

  // Poll for AI processing completion and auto-refresh photo data
  useEffect(() => {
    if (photo.aiProcessingStatus === 'processing') {
      const pollInterval = setInterval(async () => {
        try {
          const response = await fetch(`/api/photos/${photo.id}`);
          if (response.ok) {
            const updatedPhoto = await response.json();
            if (updatedPhoto.aiProcessingStatus !== 'processing') {
              // AI processing completed, update the photo data
              onPhotoUpdate(updatedPhoto);
              clearInterval(pollInterval);
              
              if (updatedPhoto.aiProcessingStatus === 'completed') {
                toast({
                  title: "AI Processing Complete",
                  description: "Tags and credit line have been generated",
                });
              } else if (updatedPhoto.aiProcessingStatus === 'failed') {
                toast({
                  title: "AI Processing Failed",
                  description: "Unable to generate tags automatically",
                  variant: "destructive",
                });
              }
            }
          }
        } catch (error) {
          console.error('Failed to poll for AI processing updates:', error);
        }
      }, 5000); // Poll every 5 seconds (only when AI is processing)

      return () => clearInterval(pollInterval);
    }
  }, [photo.id, photo.aiProcessingStatus, onPhotoUpdate, toast]);

  const { data: storyCodes } = useQuery({
    queryKey: ["/api/story-codes"],
    queryFn: async () => {
      const response = await fetch("/api/story-codes");
      if (!response.ok) throw new Error("Failed to fetch story codes");
      return response.json();
    },
  });

  const { data: groups } = useQuery({
    queryKey: ["/api/groups"],
    queryFn: async () => {
      const response = await fetch("/api/groups");
      if (!response.ok) throw new Error("Failed to fetch groups");
      return response.json();
    },
  });

  const { data: allTags } = useQuery({
    queryKey: ["/api/tags"],
    queryFn: async () => {
      const response = await fetch("/api/tags");
      if (!response.ok) throw new Error("Failed to fetch tags");
      return response.json();
    },
  });

  const updatePhotoMutation = useMutation({
    mutationFn: async (updates: Partial<PhotoWithDetails>) => {
      const response = await apiRequest("PUT", `/api/photos/${photo.id}`, updates);
      return response.json();
    },
    onSuccess: (updatedPhoto) => {
      queryClient.invalidateQueries({ queryKey: ["/api/photos"] });
      // Also invalidate status counts to update sidebar
      queryClient.invalidateQueries({ queryKey: ["/api/statistics/status"] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      onPhotoUpdate(updatedPhoto);
      toast({
        title: "Success",
        description: "Photo updated successfully",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update photo",
        variant: "destructive",
      });
    },
  });

  const addTagMutation = useMutation({
    mutationFn: async (tagName: string) => {
      // Check if this tag is already attached to this photo
      const alreadyAttached = photo.tags?.some(tag => tag.name.toLowerCase() === tagName.toLowerCase());
      if (alreadyAttached) {
        throw new Error(`Tag "${tagName}" is already attached to this photo`);
      }
      
      // First, create the tag if it doesn't exist
      const existingTag = allTags?.find((t: any) => t.name.toLowerCase() === tagName.toLowerCase());
      let tagId = existingTag?.id;
      
      if (!existingTag) {
        const createResponse = await apiRequest("POST", "/api/tags", {
          name: tagName,
          category: "general",
          isAiGenerated: false,
        });
        const newTag = await createResponse.json();
        tagId = newTag.id;
      }
      
      // Then add the photo-tag association
      await apiRequest("POST", `/api/photos/${photo.id}/tags`, {
        tagId,
        verified: true,
      });
    },
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ["/api/photos"] });
      queryClient.invalidateQueries({ queryKey: ["/api/tags"] });
      setNewTag("");
      
      // Fetch updated photo and update the panel
      try {
        const response = await fetch(`/api/photos/${photo.id}`);
        const updatedPhoto = await response.json();
        onPhotoUpdate(updatedPhoto);
      } catch (error) {
        console.error("Failed to fetch updated photo:", error);
      }
      
      toast({
        title: "Success",
        description: "Tag added successfully",
      });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to add tag",
        variant: "destructive",
      });
    },
  });

  const removeTagMutation = useMutation({
    mutationFn: async (tagId: number) => {
      await apiRequest("DELETE", `/api/photos/${photo.id}/tags/${tagId}`);
    },
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ["/api/photos"] });
      queryClient.invalidateQueries({ queryKey: ["/api/tags"] });
      
      // Fetch updated photo and update the panel
      try {
        const response = await fetch(`/api/photos/${photo.id}`);
        const updatedPhoto = await response.json();
        onPhotoUpdate(updatedPhoto);
      } catch (error) {
        console.error("Failed to fetch updated photo:", error);
      }
      
      toast({
        title: "Success",
        description: "Tag removed successfully",
      });
    },
    onError: (error: any) => {
      // Check if the error is a 404 (tag association doesn't exist)
      const isNotFound = error.message?.includes('404:') || 
                        error.message?.includes('Photo tag not found');
      
      toast({
        title: "Error",
        description: isNotFound 
          ? "Tag was already removed or doesn't exist on this photo"
          : "Failed to remove tag",
        variant: "destructive",
      });
    },
  });

  const verifyTagMutation = useMutation({
    mutationFn: async ({ tagId, verified }: { tagId: number; verified: boolean }) => {
      await apiRequest("PUT", `/api/photos/${photo.id}/tags/${tagId}/verify`, { verified });
    },
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ["/api/photos"] });
      
      // Fetch updated photo and update the panel
      try {
        const response = await fetch(`/api/photos/${photo.id}`);
        const updatedPhoto = await response.json();
        onPhotoUpdate(updatedPhoto);
      } catch (error) {
        console.error("Failed to fetch updated photo:", error);
      }
      
      toast({
        title: "Success",
        description: "Tag verification updated",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update tag verification",
        variant: "destructive",
      });
    },
  });

  const createStoryCodeMutation = useMutation({
    mutationFn: async (storyCodeData: { code: string; title: string; groupId: number }) => {
      const response = await apiRequest("POST", "/api/story-codes", storyCodeData);
      return response.json();
    },
    onSuccess: async (newStoryCode) => {
      // Use more aggressive cache invalidation to ensure dropdown updates
      await queryClient.invalidateQueries({ queryKey: ["/api/story-codes"] });
      await queryClient.refetchQueries({ queryKey: ["/api/story-codes"] });
      
      setShowCreateStoryCode(false);
      setNewStoryCode("");
      setNewStoryTitle("");
      
      // Add the new story code to the current photo
      addStoryCodeMutation.mutate(newStoryCode.id);
      
      toast({
        title: "Success",
        description: "Story code created and assigned",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to create story code",
        variant: "destructive",
      });
    },
  });

  const addStoryCodeMutation = useMutation({
    mutationFn: async (storyCodeId: number) => {
      await apiRequest("POST", `/api/photos/${photo.id}/story-codes`, {
        storyCodeId,
      });
    },
    onSuccess: async () => {
      // Invalidate all photos queries (including filtered ones)
      await queryClient.invalidateQueries({ predicate: (query) => 
        Array.isArray(query.queryKey) && query.queryKey[0] === "/api/photos" 
      });
      
      // Ensure story codes are refreshed in case of any changes
      await queryClient.invalidateQueries({ queryKey: ["/api/story-codes"] });
      
      // Also invalidate status counts to update sidebar
      await queryClient.invalidateQueries({ queryKey: ["/api/statistics/status"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      
      // Fetch updated photo data and update the parent component
      if (onPhotoUpdate) {
        try {
          const response = await fetch(`/api/photos/${photo.id}`);
          const updatedPhoto = await response.json();
          onPhotoUpdate(updatedPhoto);
        } catch (error) {
          console.error("Failed to fetch updated photo:", error);
        }
      }
      
      toast({
        title: "Success",
        description: "Story code added successfully",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to add story code",
        variant: "destructive",
      });
    },
  });

  const removeStoryCodeMutation = useMutation({
    mutationFn: async (storyCodeId: number) => {
      await apiRequest("DELETE", `/api/photos/${photo.id}/story-codes/${storyCodeId}`);
    },
    onSuccess: async () => {
      // Invalidate all photos queries (including filtered ones)
      await queryClient.invalidateQueries({ predicate: (query) => 
        Array.isArray(query.queryKey) && query.queryKey[0] === "/api/photos" 
      });
      
      // Invalidate story codes cache in case the story code is now unused and gets auto-deleted
      await queryClient.invalidateQueries({ queryKey: ["/api/story-codes"] });
      
      // Also invalidate status counts to update sidebar
      await queryClient.invalidateQueries({ queryKey: ["/api/statistics/status"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      
      // Fetch updated photo data and update the parent component
      if (onPhotoUpdate) {
        try {
          const response = await fetch(`/api/photos/${photo.id}`);
          const updatedPhoto = await response.json();
          onPhotoUpdate(updatedPhoto);
        } catch (error) {
          console.error("Failed to fetch updated photo:", error);
        }
      }
      
      toast({
        title: "Success",
        description: "Story code removed successfully",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to remove story code",
        variant: "destructive",
      });
    },
  });

  const handleCreateStoryCode = () => {
    if (!newStoryCode.trim() || !newStoryTitle.trim() || !photo.groupId) {
      toast({
        title: "Error",
        description: "Please fill in all fields",
        variant: "destructive",
      });
      return;
    }

    createStoryCodeMutation.mutate({
      code: newStoryCode.trim(),
      title: newStoryTitle.trim(),
      groupId: photo.groupId,
    });
  };

  const handleStoryCodeChange = (storyCodeId: string) => {
    updatePhotoMutation.mutate({ storyCodeId: Number(storyCodeId) });
  };

  const handleAddStoryCode = (storyCodeId: string) => {
    if (storyCodeId) {
      addStoryCodeMutation.mutate(Number(storyCodeId));
    }
  };

  const trashPhotoMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", `/api/photos/${photo.id}/trash`);
      return response.json();
    },
    onSuccess: async (updatedPhoto) => {
      await queryClient.invalidateQueries({ predicate: (query) => 
        Array.isArray(query.queryKey) && query.queryKey[0] === "/api/photos" 
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/statistics/status"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/trash/count"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      
      // Use the navigation logic to move to next photo instead of closing
      onPhotoUpdate(updatedPhoto);
      
      toast({
        title: "Success",
        description: "Photo rejected and moved to trash",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to reject photo",
        variant: "destructive",
      });
    },
  });

  const restorePhotoMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", `/api/photos/${photo.id}/restore`);
      return response.json();
    },
    onSuccess: async (updatedPhoto) => {
      await queryClient.invalidateQueries({ predicate: (query) => 
        Array.isArray(query.queryKey) && query.queryKey[0] === "/api/photos" 
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/statistics/status"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/trash/count"] });
      
      // Use navigation logic to move to next photo if this one gets filtered out
      onPhotoUpdate(updatedPhoto);
      
      toast({
        title: "Success",
        description: "Photo restored from trash",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to restore photo from trash",
        variant: "destructive",
      });
    },
  });



  const handleRemoveStoryCode = (storyCodeId: number) => {
    removeStoryCodeMutation.mutate(storyCodeId);
  };

  const handleAddTag = () => {
    if (newTag.trim()) {
      addTagMutation.mutate(newTag.trim());
    }
  };

  const updateCreditLineMutation = useMutation({
    mutationFn: async (newCreditLine: string) => {
      const response = await fetch(`/api/photos/${photo.id}/credit-line`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ creditLine: newCreditLine }),
      });
      
      if (!response.ok) {
        throw new Error('Failed to update credit line');
      }
      
      return response.json();
    },
    onSuccess: async () => {
      // Immediately invalidate and refetch current photo data
      await queryClient.invalidateQueries({ queryKey: ["/api/photos", photo.id] });
      await queryClient.invalidateQueries({ predicate: (query) => 
        Array.isArray(query.queryKey) && query.queryKey[0] === "/api/photos" 
      });
      
      // Get updated photo data and notify parent
      const photoResponse = await fetch(`/api/photos/${photo.id}`);
      if (photoResponse.ok) {
        const updatedPhoto = await photoResponse.json();
        onPhotoUpdate(updatedPhoto);
      }
      
      setIsEditingCreditLine(false);
      setTempCreditLine("");
      
      toast({
        title: "Success",
        description: "Credit line updated successfully",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update credit line",
        variant: "destructive",
      });
    },
  });

  const handleCreditLineCancel = () => {
    setTempCreditLine("");
    setIsEditingCreditLine(false);
  };

  const handleCreditLineEdit = () => {
    // Get the current credit line from the latest data
    const currentCreditLine = currentPhotoData?.creditLine || photo.creditLine || "";
    setTempCreditLine(currentCreditLine);
    setIsEditingCreditLine(true);
  };

  const handleCreditLineUpdate = () => {
    updateCreditLineMutation.mutate(tempCreditLine);
  };

  const handleCreditAuthorClick = (authorName: string) => {
    if (onSearchChange) {
      onSearchChange(`credit:${authorName}`, true);
    }
  };

  const handleCopyCreditLine = async () => {
    // Always use the most current credit line data
    const currentCreditLine = currentPhotoData?.creditLine || photo.creditLine;
    if (currentCreditLine) {
      try {
        await navigator.clipboard.writeText(currentCreditLine);
        toast({
          title: "Copied",
          description: "Credit line copied to clipboard",
        });
      } catch (error) {
        // Fallback for browsers that don't support clipboard API
        const textArea = document.createElement('textarea');
        textArea.value = currentCreditLine;
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
        toast({
          title: "Copied",
          description: "Credit line copied to clipboard",
        });
      }
    }
  };

  const handleStatusChange = (newStatus: string) => {
    updatePhotoMutation.mutate({ status: newStatus });
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  };

  // Use actual photo URL
  const imageUrl = `/api/photos/${photo.id}/thumbnail`;

  return (
    <div className="w-full bg-fc-surface border-l border-gray-200 h-[calc(100vh-4.5rem)] relative">
      {/* Header */}
      <div className="absolute top-0 left-0 right-0 p-4 border-b border-gray-200 flex items-center justify-between bg-fc-surface z-10">
        <h3 className="text-lg font-semibold text-fc-dark">Photo Details</h3>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <X size={16} />
        </Button>
      </div>
      
      {/* Scrollable Content */}
      <div className="absolute top-16 bottom-16 left-0 right-0 overflow-auto p-4">
        <div className="space-y-6">
          {/* Photo Preview */}
          <div>
            <img 
              src={imageUrl} 
              alt={photo.originalName}
              className="w-full rounded-lg shadow-sm"
            />
          </div>

          {/* Basic Info */}
          <div>
            <h4 className="text-sm font-medium text-fc-dark mb-3">Basic Information</h4>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Filename:</span>
                <span className="text-fc-dark font-medium">{photo.originalName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Size:</span>
                <span className="text-fc-dark">{formatFileSize(photo.size)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Format:</span>
                <span className="text-fc-dark">{photo.format}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Dimensions:</span>
                <span className="text-fc-dark">{photo.width} x {photo.height}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-500">Credit Line:</span>
                {isEditingCreditLine ? (
                  <div className="flex items-center space-x-2">
                    <Input
                      value={tempCreditLine}
                      onChange={(e) => setTempCreditLine(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleCreditLineUpdate();
                        }
                      }}
                      placeholder="Enter credit line"
                      className="h-6 text-xs"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleCreditLineUpdate}
                      className="h-6 px-2"
                    >
                      <Check size={12} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleCreditLineCancel}
                      className="h-6 px-2"
                    >
                      <X size={12} />
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center space-x-2">
                    <CreditAuthors 
                      creditAuthors={currentPhotoData?.creditAuthors || photo.creditAuthors}
                      creditLine={currentPhotoData?.creditLine || photo.creditLine}
                      onAuthorClick={handleCreditAuthorClick}
                    />
                    <div className="flex items-center space-x-1">
                      {(currentPhotoData?.creditLine || photo.creditLine) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={handleCopyCreditLine}
                          className="h-6 px-2"
                          title="Copy credit line to clipboard"
                        >
                          <Copy size={12} />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleCreditLineEdit}
                        className="h-6 px-2"
                        title="Edit credit line"
                      >
                        <Edit size={12} />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Group Assignment */}
          <div>
            <h4 className="text-sm font-medium text-fc-dark mb-3">Group</h4>
            <Select 
              value={currentPhotoData?.groupId?.toString() || photo.groupId?.toString() || "none"} 
              onValueChange={(value) => {
                const groupId = value === "none" ? null : Number(value);
                updatePhotoMutation.mutate({ groupId: groupId as any });
              }}
            >
              <SelectTrigger data-testid="select-group">
                <SelectValue placeholder="Select a group" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No Group</SelectItem>
                {groups?.map((group: any) => (
                  <SelectItem key={group.id} value={group.id.toString()}>
                    {group.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Story Codes */}
          <div>
            <h4 className="text-sm font-medium text-fc-dark mb-3">Story Codes</h4>
            <div className="space-y-3">
              {/* Current story codes */}
              <div className="space-y-2 mb-3">
                {photo.storyCodes?.map((storyCode) => (
                  <div key={storyCode.id} className="flex items-center justify-between bg-gray-50 p-2 rounded">
                    <button
                      onClick={() => onSearchChange && onSearchChange(`story:${storyCode.code}`, true)}
                      className="text-sm text-left flex-1 hover:text-fc-blue transition-colors cursor-pointer"
                      title="Click to search for this story code"
                    >
                      {storyCode.code} - {storyCode.title}
                    </button>
                    <button
                      onClick={() => handleRemoveStoryCode(storyCode.id)}
                      className="text-red-600 hover:text-red-800 ml-2"
                      title="Remove story code"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                {(!photo.storyCodes || photo.storyCodes.length === 0) && (
                  <p className="text-xs text-gray-500">No story codes assigned</p>
                )}
              </div>

              {/* Add new story code */}
              <div className="flex gap-2">
                <Select 
                  value="" 
                  onValueChange={handleAddStoryCode}
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue placeholder="Add story code" />
                  </SelectTrigger>
                  <SelectContent>
                    {storyCodes?.map((code: any) => (
                      <SelectItem key={code.id} value={code.id.toString()}>
                        {code.code} - {code.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Dialog open={showCreateStoryCode} onOpenChange={setShowCreateStoryCode}>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm" className="shrink-0">
                      <Plus className="h-4 w-4" />
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Create New Story Code</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div>
                        <Label htmlFor="story-code">Story Code</Label>
                        <Input
                          id="story-code"
                          value={newStoryCode}
                          onChange={(e) => setNewStoryCode(e.target.value)}
                          placeholder="e.g., TRN-PS1025"
                        />
                      </div>
                      <div>
                        <Label htmlFor="story-title">Story Title</Label>
                        <Input
                          id="story-title"
                          value={newStoryTitle}
                          onChange={(e) => setNewStoryTitle(e.target.value)}
                          placeholder="e.g., Pacific Surfliner Article"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" onClick={() => setShowCreateStoryCode(false)}>
                          Cancel
                        </Button>
                        <Button 
                          onClick={handleCreateStoryCode}
                          disabled={createStoryCodeMutation.isPending}
                        >
                          {createStoryCodeMutation.isPending ? "Creating..." : "Create Story Code"}
                        </Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </div>
          </div>

          {/* AI Tags */}
          <div>
            <h4 className="text-sm font-medium text-fc-dark mb-3">Tags</h4>
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {photo.tags?.map((tag) => (
                  <Badge 
                    key={tag.id} 
                    variant={tag.verified ? "default" : "secondary"}
                    className={cn(
                      "text-xs flex items-center cursor-pointer hover:bg-black/5 transition-colors relative group pr-1",
                      tag.verified ? "bg-green-50 text-green-700 border-green-200" : "bg-gray-50 text-gray-600 border-gray-200"
                    )}
                    onClick={() => onSearchChange && onSearchChange(`tag:${tag.name}`, true)}
                    title="Click to search for this tag"
                  >
                    {tag.name}
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-4 w-4 p-0 ml-1 rounded-full hover:bg-red-100 hover:text-red-600 transition-colors"
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                          title="Remove this tag from photo"
                        >
                          <X size={8} />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Remove Tag?</AlertDialogTitle>
                          <AlertDialogDescription>
                            Are you sure you want to remove the tag "{tag.name}" from this photo?
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction onClick={() => removeTagMutation.mutate(tag.id)}>
                            Remove Tag
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </Badge>
                ))}
              </div>
              
              <div>
                <Label className="text-xs text-gray-500">Add new tag</Label>
                <div className="flex mt-1">
                  <Input
                    type="text"
                    placeholder="Enter tag..."
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    className="flex-1 text-sm"
                    onKeyPress={(e) => e.key === 'Enter' && handleAddTag()}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleAddTag}
                    className="ml-2"
                    disabled={!newTag.trim() || addTagMutation.isPending}
                  >
                    <Plus size={12} />
                  </Button>
                </div>
              </div>
            </div>
          </div>

          {/* Source Information */}
          <div>
            <h4 className="text-sm font-medium text-fc-dark mb-3">Source Information</h4>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Source:</span>
                <span className="text-fc-dark">
                  {photo.source === "manual_upload" && photo.emailContentMarkdown 
                    ? "Manual Upload (with email content)" 
                    : photo.source?.replace("_", " ") || "Unknown"}
                </span>
              </div>
              {photo.emailFrom && (
                <div className="flex justify-between">
                  <span className="text-gray-500">From:</span>
                  <span className="text-fc-dark">{photo.emailFrom}</span>
                </div>
              )}
              {photo.emailSubject && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Subject:</span>
                  <span className="text-fc-dark">{photo.emailSubject}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-gray-500">
                  {photo.emailDate ? "Sent:" : "Uploaded:"}
                </span>
                <span className="text-fc-dark">
                  {photo.emailDate
                    ? new Date(photo.emailDate).toLocaleString()
                    : photo.uploadedAt && new Date(photo.uploadedAt).toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          {/* Email Information - Show for any photo with email content */}
          {(photo.emailTo || photo.emailCc || photo.emailContentMarkdown) && (
            <div>
              <h4 className="text-sm font-medium text-fc-dark mb-3">Email Information</h4>
              <div className="space-y-2 text-sm">
                {photo.emailTo && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">To:</span>
                    <span className="text-fc-dark">{photo.emailTo}</span>
                  </div>
                )}
                {photo.emailCc && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">CC:</span>
                    <span className="text-fc-dark">{photo.emailCc}</span>
                  </div>
                )}
                {photo.emailReplyTo && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Reply To:</span>
                    <span className="text-fc-dark">{photo.emailReplyTo}</span>
                  </div>
                )}
                {photo.emailContentMarkdown && (
                  <div className="mt-3">
                    <span className="text-gray-500 block mb-2">Email Content:</span>
                    <div className="text-fc-dark text-xs bg-gray-50 p-3 rounded-md max-h-32 overflow-y-auto border">
                      <div className="whitespace-pre-wrap">{photo.emailContentMarkdown}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Camera Information */}
          <div>
            <h4 className="text-sm font-medium text-fc-dark mb-3">Camera Information</h4>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Camera:</span>
                <span className="text-fc-dark">{photo.camera || "Unknown"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Lens:</span>
                <span className="text-fc-dark">{photo.lens || "Unknown"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Focal Length:</span>
                <span className="text-fc-dark">{photo.focalLength || "Unknown"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Aperture:</span>
                <span className="text-fc-dark">{photo.aperture || "Unknown"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">ISO:</span>
                <span className="text-fc-dark">{photo.iso || "Unknown"}</span>
              </div>
            </div>
          </div>

          {/* Status */}
          <div>
            <h4 className="text-sm font-medium text-fc-dark mb-3">Status</h4>
            <div className="w-full p-2 border border-gray-200 rounded-md bg-gray-50">
              <span className={cn(
                "text-sm font-medium capitalize",
                photo.status === "approved" && "text-green-600",
                photo.status === "rejected" && "text-red-600", 
                photo.status === "needs_review" && "text-orange-600",
                photo.status === "trashed" && "text-gray-500"
              )}>
                {photo.status.replace(/_/g, ' ')}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Action Buttons - Absolutely positioned at bottom */}
      <div className="absolute bottom-0 left-0 right-0 h-16 p-2 border-t border-gray-200 bg-fc-surface z-10">
        {/* Single Row: All four buttons side by side */}
        <div className="flex gap-1">
          {/* Approve/Unapprove Button - Left */}
          {photo.status === 'approved' ? (
            <Button 
              variant="outline"
              size="sm"
              className="flex-1 border-orange-300 text-orange-600 hover:bg-orange-50 text-xs"
              onClick={() => handleStatusChange("needs_review")}
              disabled={updatePhotoMutation.isPending}
            >
              {updatePhotoMutation.isPending ? "Unapproving..." : "Unapprove"}
            </Button>
          ) : (
            <Button 
              size="sm"
              className="flex-1 bg-fc-blue hover:bg-blue-700 text-xs"
              onClick={() => handleStatusChange("approved")}
              disabled={updatePhotoMutation.isPending}
            >
              {updatePhotoMutation.isPending ? "Approving..." : "Approve"}
            </Button>
          )}
          
          {/* Reject/Delete or Restore Button - Center-Left */}
          {photo.status === 'trashed' ? (
            <Button 
              variant="outline"
              size="sm"
              className="flex-1 text-green-600 hover:bg-green-50 text-xs"
              onClick={() => restorePhotoMutation.mutate()}
              disabled={restorePhotoMutation.isPending}
            >
              <RotateCcw className="mr-1" size={12} />
              {restorePhotoMutation.isPending ? "Restoring..." : "Restore"}
            </Button>
          ) : (
            <Button 
              variant="destructive"
              size="sm"
              className="flex-1 text-xs"
              onClick={() => trashPhotoMutation.mutate()}
              disabled={trashPhotoMutation.isPending}
            >
              <Trash2 className="mr-1" size={12} />
              {trashPhotoMutation.isPending ? "Rejecting..." : "Reject"}
            </Button>
          )}
          
          {/* Reprocess Button - Center-Right */}
          {(photo.aiProcessingStatus === 'completed' || 
            photo.aiProcessingStatus === 'failed' || 
            photo.aiProcessingStatus === 'quota_exceeded' || 
            photo.aiProcessingStatus === 'request_error') && (
            <ReprocessButton photo={photo} />
          )}
          
          {/* Download Original Button - Right */}
          <Button 
            variant="outline" 
            size="sm"
            className="flex-1 text-xs"
            onClick={() => window.open(`/api/photos/${photo.id}/download`, '_blank')}
          >
            <Download className="mr-1" size={12} />
            Download
          </Button>
        </div>
      </div>
    </div>
  );
}

// Reprocess Button Component
function ReprocessButton({ photo }: { photo: PhotoWithDetails }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const reprocessMutation = useMutation({
    mutationFn: async (strategy: 'replace' | 'add') => {
      const response = await apiRequest('POST', `/api/photos/${photo.id}/reprocess`, { strategy });
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/photos", photo.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/photos"] });
      queryClient.invalidateQueries({ queryKey: ["/api/statistics/ai-processing"] });
      
      toast({
        title: "Photo Reprocessing Started",
        description: data.message,
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to reprocess photo",
        variant: "destructive",
      });
    },
  });

  // For failed photos, show simple reprocess button
  if (photo.aiProcessingStatus === 'failed' || 
      photo.aiProcessingStatus === 'quota_exceeded' || 
      photo.aiProcessingStatus === 'request_error') {
    return (
      <Button 
        variant="outline"
        size="sm"
        className="flex-1 text-xs"
        onClick={() => reprocessMutation.mutate('add')}
        disabled={reprocessMutation.isPending}
      >
        <RefreshCcw className="mr-1" size={12} />
        {reprocessMutation.isPending ? "Processing..." : "Reprocess"}
      </Button>
    );
  }

  // For completed photos, show strategy selection dialog
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button 
          variant="outline"
          size="sm"
          className="flex-1 text-xs"
          disabled={reprocessMutation.isPending}
        >
          <RefreshCcw className="mr-1" size={12} />
          {reprocessMutation.isPending ? "Processing..." : "Reprocess"}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reprocess Photo?</AlertDialogTitle>
          <AlertDialogDescription>
            How would you like to handle the existing AI-generated tags when reprocessing this photo?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction 
            onClick={() => reprocessMutation.mutate('add')}
            className="mr-2"
          >
            Add New Tags
          </AlertDialogAction>
          <AlertDialogAction 
            onClick={() => reprocessMutation.mutate('replace')}
            className="bg-red-600 hover:bg-red-700"
          >
            Replace All AI Tags
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

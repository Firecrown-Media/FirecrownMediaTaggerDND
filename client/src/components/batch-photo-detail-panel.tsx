import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { X, Check, Plus, Download, Trash2, Copy, Edit, Users, RefreshCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Separator } from "@/components/ui/separator";
import type { PhotoWithDetails } from "@shared/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import PhotoDetailPanel from "./photo-detail-panel";

interface BatchPhotoDetailPanelProps {
  selectedPhotos: PhotoWithDetails[];
  onClose: () => void;
  onPhotoUpdate: (photo: PhotoWithDetails) => void;
  onSearchChange?: (search: string, immediate?: boolean) => void;
  onExitMultiSelect: () => void;
}

export default function BatchPhotoDetailPanel({ 
  selectedPhotos, 
  onClose, 
  onPhotoUpdate, 
  onSearchChange,
  onExitMultiSelect 
}: BatchPhotoDetailPanelProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [isAddingStoryCode, setIsAddingStoryCode] = useState(false);
  const [newStoryCode, setNewStoryCode] = useState("");
  const [newStoryTitle, setNewStoryTitle] = useState("");
  const [newTagName, setNewTagName] = useState("");
  const [newStoryCodeSearch, setNewStoryCodeSearch] = useState("");
  const [batchCreditLine, setBatchCreditLine] = useState("");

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

  const { data: creditAuthors } = useQuery({
    queryKey: ["/api/credit-authors"],
    queryFn: async () => {
      const response = await fetch("/api/credit-authors");
      if (!response.ok) throw new Error("Failed to fetch credit authors");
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

  // Fetch fresh data for selected photos to ensure UI updates
  const { data: freshSelectedPhotos } = useQuery({
    queryKey: ["/api/photos/selected", selectedPhotos.map(p => p.id)],
    queryFn: async () => {
      const freshPhotos = await Promise.all(
        selectedPhotos.map(async (photo) => {
          const response = await fetch(`/api/photos/${photo.id}`);
          if (!response.ok) return photo; // fallback to original if fetch fails
          return response.json();
        })
      );
      return freshPhotos;
    },
    enabled: selectedPhotos.length > 0,
  });

  // Batch approve mutation
  const batchApproveMutation = useMutation({
    mutationFn: async (photoIds: number[]) => {
      return apiRequest('POST', '/api/photos/batch/status', {
        photoIds,
        status: 'approved'
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/statistics/status'] });
      queryClient.invalidateQueries({ queryKey: ['/api/statistics/ai-processing'] });
      queryClient.invalidateQueries({ queryKey: ['/api/groups'] });
      queryClient.invalidateQueries({ queryKey: ['/api/photos/selected'] });
      toast({
        title: "Success",
        description: `${selectedPhotos.length} photos approved`,
      });
      onExitMultiSelect();
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to approve photos",
        variant: "destructive",
      });
    },
  });

  // Batch reject mutation
  const batchRejectMutation = useMutation({
    mutationFn: async (photoIds: number[]) => {
      return apiRequest('POST', '/api/photos/batch/status', {
        photoIds,
        status: 'trashed'
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/statistics/status'] });
      queryClient.invalidateQueries({ queryKey: ['/api/statistics/ai-processing'] });
      queryClient.invalidateQueries({ queryKey: ['/api/groups'] });
      queryClient.invalidateQueries({ queryKey: ['/api/trash/count'] });
      queryClient.invalidateQueries({ queryKey: ['/api/photos/selected'] });
      toast({
        title: "Success",
        description: `${selectedPhotos.length} photos moved to trash`,
      });
      onExitMultiSelect();
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to reject photos",
        variant: "destructive",
      });
    },
  });

  // Batch unapprove mutation
  const batchUnapproveMutation = useMutation({
    mutationFn: async (photoIds: number[]) => {
      return apiRequest('POST', '/api/photos/batch/status', {
        photoIds,
        status: 'needs_review'
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/statistics/status'] });
      queryClient.invalidateQueries({ queryKey: ['/api/statistics/ai-processing'] });
      queryClient.invalidateQueries({ queryKey: ['/api/groups'] });
      queryClient.invalidateQueries({ queryKey: ['/api/photos/selected'] });
      toast({
        title: "Success",
        description: `${selectedPhotos.length} photos set to needs review`,
      });
      onExitMultiSelect();
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to unapprove photos",
        variant: "destructive",
      });
    },
  });

  // Batch reprocess mutation
  const batchReprocessMutation = useMutation({
    mutationFn: async ({ photoIds, strategy }: { photoIds: number[], strategy: 'add' | 'replace' }) => {
      return apiRequest('POST', '/api/photos/batch/reprocess', {
        photoIds,
        strategy
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/statistics/ai-processing'] });
      toast({
        title: "Success",
        description: `${selectedPhotos.length} photos queued for reprocessing`,
      });
      onExitMultiSelect();
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to queue photos for reprocessing",
        variant: "destructive",
      });
    },
  });

  // Batch group assignment mutation
  const batchGroupMutation = useMutation({
    mutationFn: async ({ photoIds, groupId }: { photoIds: number[], groupId: number | null }) => {
      return apiRequest('POST', '/api/photos/batch/group', {
        photoIds,
        groupId
      });
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/groups'] });
      queryClient.invalidateQueries({ queryKey: ['/api/photos/selected'] });
      const groupName = variables.groupId === null ? 'No Group' : groups?.find((g: any) => g.id === variables.groupId)?.name || 'selected group';
      toast({
        title: "Success",
        description: `${selectedPhotos.length} photos assigned to ${groupName}`,
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to assign photos to group",
        variant: "destructive",
      });
    },
  });

  // Batch add tag mutation
  const batchAddTagMutation = useMutation({
    mutationFn: async ({ tagId, photoIds }: { tagId: number; photoIds: number[] }) => {
      if (!tagId || !Array.isArray(photoIds) || photoIds.length === 0) {
        throw new Error("Invalid parameters: tagId and photoIds are required");
      }
      return apiRequest('POST', '/api/photos/batch/tags', { photoIds, tagId });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/tags'] });
      // Refresh individual photos to update batch panel
      selectedPhotos.forEach(photo => {
        queryClient.invalidateQueries({ queryKey: ['/api/photos', photo.id] });
      });
      toast({
        title: "Success",
        description: "Tag added to all selected photos",
      });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: `Failed to add tag: ${error.message}`,
        variant: "destructive",
      });
    },
  });

  // Batch add story code mutation
  const batchAddStoryCodeMutation = useMutation({
    mutationFn: async ({ storyCodeId, photoIds }: { storyCodeId: number; photoIds: number[] }) => {
      if (!storyCodeId || !Array.isArray(photoIds) || photoIds.length === 0) {
        throw new Error("Invalid parameters: storyCodeId and photoIds are required");
      }
      return apiRequest('POST', '/api/photos/batch/story-codes', { photoIds, storyCodeId });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/story-codes'] });
      // Refresh individual photos to update batch panel
      selectedPhotos.forEach(photo => {
        queryClient.invalidateQueries({ queryKey: ['/api/photos', photo.id] });
      });
      toast({
        title: "Success",
        description: "Story code added to all selected photos",
      });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: `Failed to add story code: ${error.message}`,
        variant: "destructive",
      });
    },
  });

  // Batch remove tag mutation
  const batchRemoveTagMutation = useMutation({
    mutationFn: async ({ tagId, photoIds }: { tagId: number; photoIds: number[] }) => {
      return apiRequest('POST', '/api/photos/batch/tags/remove', { tagId, photoIds });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/tags'] });
      // Refresh individual photos to update batch panel
      selectedPhotos.forEach(photo => {
        queryClient.invalidateQueries({ queryKey: ['/api/photos', photo.id] });
      });
      toast({
        title: "Success", 
        description: "Tag removed from all selected photos",
      });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: "Failed to remove tag from some photos",
        variant: "destructive",
      });
    },
  });

  // Batch remove story code mutation
  const batchRemoveStoryCodeMutation = useMutation({
    mutationFn: async ({ storyCodeId, photoIds }: { storyCodeId: number; photoIds: number[] }) => {
      return apiRequest('POST', '/api/photos/batch/story-codes/remove', { storyCodeId, photoIds });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      queryClient.invalidateQueries({ queryKey: ['/api/story-codes'] });
      // Refresh individual photos to update batch panel
      selectedPhotos.forEach(photo => {
        queryClient.invalidateQueries({ queryKey: ['/api/photos', photo.id] });
      });
      toast({
        title: "Success",
        description: "Story code removed from all selected photos", 
      });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: "Failed to remove story code from some photos",
        variant: "destructive",
      });
    },
  });

  // Batch update credit line mutation
  const batchUpdateCreditLineMutation = useMutation({
    mutationFn: async ({ creditLine, photoIds }: { creditLine: string; photoIds: number[] }) => {
      return apiRequest('POST', '/api/photos/batch/credit-line', {
        photoIds,
        creditLine
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
      // Refresh individual photos to update batch panel
      selectedPhotos.forEach(photo => {
        queryClient.invalidateQueries({ queryKey: ['/api/photos', photo.id] });
      });
      toast({
        title: "Success",
        description: "Credit line updated for all selected photos",
      });
      setBatchCreditLine("");
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update credit line for some photos",
        variant: "destructive",
      });
    },
  });

  // Create new tag mutation
  const createTagMutation = useMutation({
    mutationFn: async (tagData: { name: string; category: string }) => {
      const response = await fetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tagData),
      });
      if (!response.ok) throw new Error('Failed to create tag');
      return response.json();
    },
    onSuccess: (newTag) => {
      queryClient.invalidateQueries({ queryKey: ['/api/tags'] });
      // Add the new tag to all selected photos
      batchAddTagMutation.mutate({ 
        tagId: newTag.id, 
        photoIds: selectedPhotos.map(p => p.id) 
      });
      setNewTagName("");
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to create tag",
        variant: "destructive",
      });
    },
  });

  // Create story code mutation
  const createStoryCodeMutation = useMutation({
    mutationFn: async (storyCodeData: { code: string; title: string; groupId: number }) => {
      const response = await fetch('/api/story-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(storyCodeData),
      });
      if (!response.ok) throw new Error('Failed to create story code');
      return response.json();
    },
    onSuccess: (newStoryCode) => {
      queryClient.invalidateQueries({ queryKey: ['/api/story-codes'] });
      // Add the new story code to all selected photos
      batchAddStoryCodeMutation.mutate({ 
        storyCodeId: newStoryCode.id, 
        photoIds: selectedPhotos.map(p => p.id) 
      });
      setNewStoryCodeSearch("");
      setNewStoryCode("");
      setNewStoryTitle("");
      setIsAddingStoryCode(false);
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to create story code",
        variant: "destructive",
      });
    },
  });

  const handleBatchApprove = () => {
    batchApproveMutation.mutate(selectedPhotos.map(p => p.id));
  };

  const handleBatchReject = () => {
    batchRejectMutation.mutate(selectedPhotos.map(p => p.id));
  };

  const handleBatchUnapprove = () => {
    batchUnapproveMutation.mutate(selectedPhotos.map(p => p.id));
  };

  const handleBatchReprocess = (strategy: 'add' | 'replace') => {
    batchReprocessMutation.mutate({ 
      photoIds: selectedPhotos.map(p => p.id), 
      strategy 
    });
  };

  const handleBatchDownload = async () => {
    try {
      const photoIds = selectedPhotos.map(p => p.id);
      
      const response = await fetch('/api/photos/batch/download', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ photoIds }),
      });

      if (!response.ok) {
        throw new Error('Failed to create zip file');
      }

      // Get the filename from the response headers
      const contentDisposition = response.headers.get('Content-Disposition');
      const filename = contentDisposition 
        ? contentDisposition.split('filename=')[1]?.replace(/"/g, '')
        : `photos_${selectedPhotos.length}photos.zip`;

      // Create blob and download
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      toast({
        title: "Success",
        description: `Downloaded ${selectedPhotos.length} photos as zip file`,
      });
    } catch (error) {
      console.error('Batch download error:', error);
      toast({
        title: "Error",
        description: "Failed to download photos",
        variant: "destructive",
      });
    }
  };

  const handleAddTag = (tagId: number) => {
    batchAddTagMutation.mutate({ 
      tagId, 
      photoIds: selectedPhotos.map(p => p.id) 
    });
  };

  const handleCreateAndAddTag = () => {
    if (!newTagName.trim()) return;
    
    createTagMutation.mutate({
      name: newTagName.trim().toLowerCase(),
      category: 'batch-added'
    });
  };

  const handleAddStoryCode = (storyCodeId: number) => {
    batchAddStoryCodeMutation.mutate({ 
      storyCodeId, 
      photoIds: selectedPhotos.map(p => p.id) 
    });
  };

  const handleRemoveTag = (tagId: number) => {
    batchRemoveTagMutation.mutate({
      tagId,
      photoIds: selectedPhotos.map(p => p.id)
    });
  };

  const handleRemoveStoryCode = (storyCodeId: number) => {
    batchRemoveStoryCodeMutation.mutate({
      storyCodeId,
      photoIds: selectedPhotos.map(p => p.id)
    });
  };

  const handleCreateAndAddStoryCode = () => {
    if (!newStoryCode.trim() || !newStoryTitle.trim()) return;
    
    // Use the first photo's group or default to Astronomy (id: 802 from seeded data)
    const groupId = selectedPhotos[0]?.groupId || 802;
    
    createStoryCodeMutation.mutate({
      code: newStoryCode.trim().toUpperCase(),
      title: newStoryTitle.trim(),
      groupId
    });
  };

  const handleUpdateCreditLine = () => {
    if (!batchCreditLine.trim()) return;
    
    batchUpdateCreditLineMutation.mutate({
      creditLine: batchCreditLine.trim(),
      photoIds: selectedPhotos.map(p => p.id)
    });
  };

  // Use fresh photo data if available, otherwise fall back to selected photos
  const photosToUse = freshSelectedPhotos || selectedPhotos;

  // Get unique tags across all selected photos and sort alphabetically
  const allTags = photosToUse.reduce((acc, photo) => {
    photo.tags?.forEach(tag => {
      if (!acc.some(t => t.id === tag.id)) {
        acc.push(tag);
      }
    });
    return acc;
  }, [] as any[]).sort((a, b) => 
    a.name.toLowerCase().localeCompare(b.name.toLowerCase())
  );

  // Get unique story codes across all selected photos and sort alphabetically
  const allStoryCodes = photosToUse.reduce((acc, photo) => {
    photo.storyCodes?.forEach(sc => {
      if (!acc.some(s => s.id === sc.id)) {
        acc.push(sc);
      }
    });
    return acc;
  }, [] as any[]).sort((a, b) => 
    a.code.toLowerCase().localeCompare(b.code.toLowerCase())
  );

  // Analyze photo statuses to determine which buttons to show
  const photoStatuses = photosToUse.map(photo => photo.status);
  const hasApproved = photoStatuses.includes('approved');
  const hasNeedsReview = photoStatuses.includes('needs_review');
  const hasRejected = photoStatuses.includes('rejected');
  const hasTrashed = photoStatuses.includes('trashed');

  // Determine which action buttons to show
  const showApprove = hasNeedsReview || hasRejected || hasTrashed;
  const showUnapprove = hasApproved;

  // If only one photo is selected, show the single photo detail panel
  if (selectedPhotos.length === 1) {
    return (
      <PhotoDetailPanel
        photo={selectedPhotos[0]}
        onClose={onClose}
        onPhotoUpdate={onPhotoUpdate}
        onSearchChange={onSearchChange}
      />
    );
  }

  return (
    <div className="w-96 h-full bg-fc-surface border-l border-gray-200 flex flex-col overflow-hidden">
      <div className="p-4 border-b border-gray-200 bg-fc-surface">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center space-x-2">
            <Users className="h-5 w-5 text-fc-blue" />
            <h2 className="text-lg font-semibold text-fc-dark">Batch Edit</h2>
          </div>
          <Button variant="ghost" size="sm" onClick={onExitMultiSelect} className="h-8 w-8 p-0">
            <X size={16} />
          </Button>
        </div>
        <p className="text-sm text-gray-500">
          {selectedPhotos.length} photos selected
        </p>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-6">
        
        {/* Preview Grid */}
        <div>
          <Label className="text-sm font-medium text-fc-dark mb-2 block">Selected Photos</Label>
          <div className="grid grid-cols-4 gap-2 max-h-32 overflow-auto">
            {selectedPhotos.slice(0, 12).map((photo) => (
              <div key={photo.id} className="relative">
                <img
                  src={`/api/photos/${photo.id}/thumbnail`}
                  alt={photo.originalName}
                  className="w-full h-16 object-cover rounded border"
                />
              </div>
            ))}
            {selectedPhotos.length > 12 && (
              <div className="w-full h-16 bg-gray-100 rounded border flex items-center justify-center text-xs text-gray-500">
                +{selectedPhotos.length - 12}
              </div>
            )}
          </div>
        </div>

        <Separator />

        {/* Tags Section */}
        <div className="space-y-3">
          <Label className="text-sm font-medium text-fc-dark">Tags</Label>
          
          {/* Current tags */}
          {allTags.length > 0 && (
            <div>
              <p className="text-xs text-gray-500 mb-2">Tags found across selected photos:</p>
              <div className="flex flex-wrap gap-1">
                {allTags.map((tag) => (
                  <Badge key={tag.id} variant="secondary" className="text-xs relative group pr-6">
                    <span>{tag.name}</span>
                    <button
                      onClick={() => handleRemoveTag(tag.id)}
                      className="absolute right-1 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 focus:outline-none"
                      disabled={batchRemoveTagMutation.isPending}
                      title="Remove tag from all selected photos"
                    >
                      ×
                    </button>
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Autocomplete tag input */}
          <div className="space-y-2">
            <Label className="text-xs text-gray-600">Add Tag (type to search or create new)</Label>
            <div className="relative">
              <Input
                placeholder="Type tag name..."
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                className="w-full"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCreateAndAddTag();
                  }
                }}
              />
              {newTagName && (
                <div className="absolute top-full left-0 right-0 bg-white border border-gray-200 rounded-md mt-1 max-h-40 overflow-y-auto z-50">
                  {tags?.filter((tag: any) => 
                    tag.name.toLowerCase().includes(newTagName.toLowerCase())
                  ).slice(0, 5).map((tag: any) => (
                    <div
                      key={tag.id}
                      className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm"
                      onClick={() => {
                        handleAddTag(tag.id);
                        setNewTagName("");
                      }}
                    >
                      {tag.name}
                    </div>
                  ))}
                  {newTagName.trim() && !tags?.some((tag: any) => 
                    tag.name.toLowerCase() === newTagName.toLowerCase()
                  ) && (
                    <div
                      className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm border-t border-gray-200"
                      onClick={handleCreateAndAddTag}
                    >
                      <span className="text-green-600">+ Create "{newTagName.trim()}"</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <Separator />

        {/* Story Codes Section */}
        <div className="space-y-3">
          <Label className="text-sm font-medium text-fc-dark">Story Codes</Label>
          
          {/* Current story codes */}
          {allStoryCodes.length > 0 && (
            <div>
              <p className="text-xs text-gray-500 mb-2">Story codes found across selected photos:</p>
              <div className="flex flex-wrap gap-1">
                {allStoryCodes.map((storyCode) => (
                  <Badge key={storyCode.id} variant="outline" className="text-xs font-mono relative group pr-6">
                    <span>{storyCode.code}</span>
                    <button
                      onClick={() => handleRemoveStoryCode(storyCode.id)}
                      className="absolute right-1 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 focus:outline-none"
                      disabled={batchRemoveStoryCodeMutation.isPending}
                      title="Remove story code from all selected photos"
                    >
                      ×
                    </button>
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Autocomplete story code input */}
          <div className="space-y-2">
            <Label className="text-xs text-gray-600">Add Story Code (type to search or create new)</Label>
            <div className="relative">
              <Input
                placeholder="Type story code or title..."
                value={newStoryCodeSearch}
                onChange={(e) => setNewStoryCodeSearch(e.target.value)}
                className="w-full"
              />
              {newStoryCodeSearch && (
                <div className="absolute top-full left-0 right-0 bg-white border border-gray-200 rounded-md mt-1 max-h-40 overflow-y-auto z-50">
                  {storyCodes?.filter((storyCode: any) => 
                    storyCode.code.toLowerCase().includes(newStoryCodeSearch.toLowerCase()) ||
                    storyCode.title.toLowerCase().includes(newStoryCodeSearch.toLowerCase())
                  ).slice(0, 5).map((storyCode: any) => (
                    <div
                      key={storyCode.id}
                      className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm"
                      onClick={() => {
                        handleAddStoryCode(storyCode.id);
                        setNewStoryCodeSearch("");
                      }}
                    >
                      <div className="font-mono text-xs">{storyCode.code}</div>
                      <div className="text-gray-600">{storyCode.title}</div>
                    </div>
                  ))}
                  {newStoryCodeSearch.trim() && !storyCodes?.some((storyCode: any) => 
                    storyCode.code.toLowerCase() === newStoryCodeSearch.toLowerCase() ||
                    storyCode.title.toLowerCase() === newStoryCodeSearch.toLowerCase()
                  ) && (
                    <div
                      className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm border-t border-gray-200"
                      onClick={() => setIsAddingStoryCode(true)}
                    >
                      <span className="text-green-600">+ Create new story code</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <Separator />

        {/* Group Assignment Section */}
        <div className="space-y-3">
          <Label className="text-sm font-medium text-fc-dark">Group</Label>
          <Select 
            value="" 
            onValueChange={(value) => {
              const groupId = value === "none" ? null : Number(value);
              batchGroupMutation.mutate({ 
                photoIds: selectedPhotos.map(p => p.id), 
                groupId 
              });
            }}
          >
            <SelectTrigger data-testid="batch-select-group">
              <SelectValue placeholder="Assign to group..." />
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

        <Separator />

        {/* Credit Line Section */}
        <div className="space-y-3">
          <Label className="text-sm font-medium text-fc-dark">Credit Line</Label>
          <div className="space-y-2">
            <Label className="text-xs text-gray-600">Set Credit Line for All (type to search existing)</Label>
            <div className="relative">
              <Input
                placeholder="Type credit line..."
                value={batchCreditLine}
                onChange={(e) => setBatchCreditLine(e.target.value)}
                className="w-full"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleUpdateCreditLine();
                  }
                }}
              />
              {batchCreditLine && creditAuthors && (
                <div className="absolute top-full left-0 right-0 bg-white border border-gray-200 rounded-md mt-1 max-h-40 overflow-y-auto z-50">
                  {creditAuthors?.filter((author: any) => 
                    author.name.toLowerCase().includes(batchCreditLine.toLowerCase())
                  ).slice(0, 5).map((author: any) => (
                    <div
                      key={author.id}
                      className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm"
                      onClick={() => {
                        setBatchCreditLine(author.name);
                      }}
                    >
                      {author.name}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="p-4 bg-fc-surface border-t border-gray-200 mt-auto">
        {/* Status Action Buttons Row */}
        <div className="flex space-x-2 mb-2">
          {showApprove && (
            <Button
              onClick={handleBatchApprove}
              disabled={batchApproveMutation.isPending}
              className="flex-1 bg-green-600 hover:bg-green-700 text-white text-xs h-8"
            >
              {batchApproveMutation.isPending ? "Approving..." : "Approve All"}
            </Button>
          )}
          {showUnapprove && (
            <Button
              onClick={handleBatchUnapprove}
              disabled={batchUnapproveMutation.isPending}
              className="flex-1 bg-yellow-600 hover:bg-yellow-700 text-white text-xs h-8"
            >
              {batchUnapproveMutation.isPending ? "Unapproving..." : "Unapprove All"}
            </Button>
          )}
          <Button
            onClick={handleBatchReject}
            disabled={batchRejectMutation.isPending}
            className="flex-1 bg-red-600 hover:bg-red-700 text-white text-xs h-8"
          >
            {batchRejectMutation.isPending ? "Rejecting..." : "Reject All"}
          </Button>
        </div>
        
        {/* AI Processing and Download Button Row */}
        <div className="flex space-x-2 mb-2">
          {(() => {
            // Check if any selected photos have existing AI-generated tags
            const hasExistingAiTags = selectedPhotos.some(photo => 
              photo.tags && photo.tags.some(tag => tag.category === 'ai_generated')
            );
            
            if (hasExistingAiTags) {
              // Show AlertDialog for strategy selection
              return (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      variant="outline"
                      className="flex-1 text-xs h-8"
                      disabled={batchReprocessMutation.isPending}
                    >
                      <RefreshCcw size={14} className="mr-1" />
                      {batchReprocessMutation.isPending ? "Processing..." : "Reprocess All"}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Reprocess Photos</AlertDialogTitle>
                      <AlertDialogDescription>
                        How would you like to handle existing AI-generated tags for these {selectedPhotos.length} photos?
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => handleBatchReprocess('add')}
                        className="bg-blue-600 hover:bg-blue-700"
                      >
                        Add New Tags
                      </AlertDialogAction>
                      <AlertDialogAction
                        onClick={() => handleBatchReprocess('replace')}
                        className="bg-orange-600 hover:bg-orange-700"
                      >
                        Replace All Tags
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              );
            } else {
              // Show direct button for immediate reprocessing
              return (
                <Button
                  onClick={() => handleBatchReprocess('add')}
                  variant="outline"
                  className="flex-1 text-xs h-8"
                  disabled={batchReprocessMutation.isPending}
                >
                  <RefreshCcw size={14} className="mr-1" />
                  {batchReprocessMutation.isPending ? "Processing..." : "Reprocess All"}
                </Button>
              );
            }
          })()}
        </div>

        {/* Download Button Row */}
        <div className="flex">
          <Button
            onClick={handleBatchDownload}
            variant="outline"
            className="w-full text-xs h-8"
          >
            <Download size={14} className="mr-1" />
            Download All ({selectedPhotos.length})
          </Button>
        </div>
      </div>

      {/* Story Code Creation Dialog */}
      <Dialog open={isAddingStoryCode} onOpenChange={setIsAddingStoryCode}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Create New Story Code</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-4">
            <div className="space-y-2">
              <Label htmlFor="story-code">Story Code</Label>
              <Input
                id="story-code"
                placeholder="e.g., ASY-NE0123"
                value={newStoryCode}
                onChange={(e) => setNewStoryCode(e.target.value)}
                className="uppercase"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="story-title">Story Title</Label>
              <Input
                id="story-title"
                placeholder="e.g., NGC 1234 Nebula Review"
                value={newStoryTitle}
                onChange={(e) => setNewStoryTitle(e.target.value)}
              />
            </div>
            <div className="flex justify-end space-x-2 pt-4">
              <Button variant="outline" onClick={() => setIsAddingStoryCode(false)}>
                Cancel
              </Button>
              <Button 
                onClick={handleCreateAndAddStoryCode}
                disabled={!newStoryCode.trim() || !newStoryTitle.trim() || createStoryCodeMutation.isPending}
              >
                {createStoryCodeMutation.isPending ? "Creating..." : "Create & Add"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
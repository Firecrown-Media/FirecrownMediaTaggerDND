import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import { CloudUpload, X, Upload, CheckCircle, AlertCircle } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useDropzone } from "react-dropzone";
import { cn } from "@/lib/utils";

interface UploadModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface UploadFile {
  file: File;
  status: "pending" | "uploading" | "success" | "error";
  progress: number;
  error?: string;
}

export default function UploadModal({ isOpen, onClose }: UploadModalProps) {
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<string>("");
  const [selectedStoryCode, setSelectedStoryCode] = useState<string>("");
  const [creditLine, setCreditLine] = useState<string>("");
  const [enableAiTagging, setEnableAiTagging] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [showCreateStoryCode, setShowCreateStoryCode] = useState(false);
  const [newStoryCode, setNewStoryCode] = useState("");
  const [newStoryTitle, setNewStoryTitle] = useState("");
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: groups } = useQuery({
    queryKey: ["/api/groups"],
    queryFn: async () => {
      const response = await fetch("/api/groups");
      if (!response.ok) throw new Error("Failed to fetch groups");
      return response.json();
    },
  });

  const { data: storyCodes } = useQuery({
    queryKey: ["/api/story-codes", "all"],
    queryFn: async () => {
      const response = await fetch("/api/story-codes?includeAll=true");
      if (!response.ok) throw new Error("Failed to fetch story codes");
      return response.json();
    },
  });

  const uploadMutation = useMutation({
    mutationFn: async (formData: FormData) => {
      const response = await fetch("/api/photos/upload", {
        method: "POST",
        body: formData,
      });
      
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Upload failed");
      }
      
      return response.json();
    },
    onSuccess: (data) => {
      // Invalidate all relevant queries to update counters
      queryClient.invalidateQueries({ queryKey: ["/api/photos"] });
      queryClient.invalidateQueries({ queryKey: ["/api/statistics/ai-processing"] });
      queryClient.invalidateQueries({ queryKey: ["/api/statistics/status"] });
      queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      
      // Show success message with duplicate information
      let description = `Uploaded ${data.photos.length} photos successfully`;
      if (data.duplicates && data.duplicates.length > 0) {
        description += `\n${data.duplicates.length} duplicates were skipped`;
      }
      
      toast({
        title: "Upload Complete",
        description: description,
      });
      
      // If there are duplicates, show additional information
      if (data.duplicates && data.duplicates.length > 0) {
        toast({
          title: "Duplicates Found",
          description: `Found ${data.duplicates.length} duplicate files that were already uploaded`,
          variant: "default",
        });
      }
      
      handleClose();
    },
    onError: (error) => {
      toast({
        title: "Upload Failed",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: {
      'image/jpeg': ['.jpg', '.jpeg'],
      'image/png': ['.png'],
      'image/tiff': ['.tiff', '.tif'],
      'image/raw': ['.raw', '.cr2', '.nef', '.arw'],
      'message/rfc822': ['.eml'],
      'application/octet-stream': ['.eml'],
    },
    onDrop: (acceptedFiles) => {
      const newFiles = acceptedFiles.map(file => ({
        file,
        status: "pending" as const,
        progress: 0,
      }));
      setFiles(prev => [...prev, ...newFiles]);
    },
    onDropRejected: (rejectedFiles) => {
      rejectedFiles.forEach(rejection => {
        const errors = rejection.errors.map(error => error.message).join(", ");
        toast({
          title: "File Rejected",
          description: `${rejection.file.name}: ${errors}`,
          variant: "destructive",
        });
      });
    },
  });

  const handleRemoveFile = (index: number) => {
    setFiles(prev => prev.filter((_, i) => i !== index));
  };

  const handleUpload = async () => {
    if (files.length === 0) return;

    if (!selectedGroup) {
      toast({
        title: "Group Required",
        description: "Please select a group before uploading photos",
        variant: "destructive",
      });
      return;
    }

    setIsUploading(true);
    const formData = new FormData();
    
    files.forEach(fileItem => {
      formData.append("photos", fileItem.file);
    });
    
    // Send group and story code information
    if (selectedGroup) {
      formData.append("groupId", selectedGroup);
    }
    
    if (selectedStoryCode) {
      formData.append("storyCodeId", selectedStoryCode);
    }
    
    if (creditLine) {
      formData.append("creditLine", creditLine);
    }
    
    formData.append("enableAiTagging", enableAiTagging.toString());

    try {
      await uploadMutation.mutateAsync(formData);
    } finally {
      setIsUploading(false);
    }
  };

  const handleClose = () => {
    setFiles([]);
    setSelectedGroup("");
    setSelectedStoryCode("");
    setCreditLine("");
    setEnableAiTagging(true);
    setIsUploading(false);
    onClose();
  };

  // Filter story codes by selected group
  const filteredStoryCodes = storyCodes?.filter(
    (storyCode: any) => !selectedGroup || storyCode.groupId === parseInt(selectedGroup)
  ) || [];

  // Debug logging
  console.log('Upload Modal Debug:', {
    selectedGroup,
    storyCodes: storyCodes?.length || 0,
    filteredStoryCodes: filteredStoryCodes.length,
    allStoryCodes: storyCodes
  });

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  };

  const totalSize = files.reduce((sum, file) => sum + file.file.size, 0);
  const canUpload = files.length > 0 && selectedGroup && !isUploading;

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>Upload Photos & Email Files</DialogTitle>
        </DialogHeader>
        
        <div className="flex-1 overflow-y-auto space-y-6 pr-2">
          {/* Dropzone */}
          <div
            {...getRootProps()}
            className={cn(
              "border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors",
              isDragActive ? "border-fc-blue bg-blue-50" : "border-gray-300",
              "hover:border-fc-blue hover:bg-blue-50"
            )}
          >
            <input {...getInputProps()} />
            <CloudUpload className="mx-auto text-4xl text-gray-400 mb-4" size={48} />
            <h4 className="text-lg font-medium text-fc-dark mb-2">
              {isDragActive ? "Drop photos here" : "Drop photos here or browse"}
            </h4>
            <p className="text-gray-500 mb-4">Supports JPG, PNG, TIFF, RAW, and EML formats</p>
            <Button variant="outline" className="bg-fc-blue text-white hover:bg-blue-700">
              Browse Files
            </Button>
          </div>

          {/* File List */}
          {files.length > 0 && (
            <div className="space-y-2 max-h-32 overflow-y-auto border rounded-lg p-2 bg-gray-50">
              <div className="text-sm text-gray-500 mb-2">
                {files.length} file{files.length !== 1 ? 's' : ''} selected ({formatFileSize(totalSize)})
              </div>
              {files.map((fileItem, index) => (
                <div key={index} className="flex items-center justify-between p-2 bg-gray-50 rounded-lg">
                  <div className="flex items-center space-x-3">
                    <div className="w-8 h-8 bg-gray-200 rounded flex items-center justify-center">
                      {fileItem.status === "success" && <CheckCircle className="text-green-600" size={16} />}
                      {fileItem.status === "error" && <AlertCircle className="text-red-600" size={16} />}
                      {fileItem.status === "pending" && <Upload className="text-gray-600" size={16} />}
                    </div>
                    <div>
                      <div className="text-sm font-medium text-fc-dark">{fileItem.file.name}</div>
                      <div className="text-xs text-gray-500">{formatFileSize(fileItem.file.size)}</div>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRemoveFile(index)}
                    disabled={isUploading}
                  >
                    <X size={16} />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Upload Progress */}
          {isUploading && (
            <div className="space-y-2">
              <div className="text-sm text-gray-500">Uploading photos...</div>
              <Progress value={uploadMutation.isPending ? 50 : 100} className="w-full" />
            </div>
          )}

          {/* Settings */}
          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium text-fc-dark">Group</Label>
              <Select value={selectedGroup} onValueChange={(value) => {
                setSelectedGroup(value);
                setSelectedStoryCode(""); // Reset story code when group changes
              }}>
                <SelectTrigger className="w-full mt-1">
                  <SelectValue placeholder="Select group (required)" />
                </SelectTrigger>
                <SelectContent>
                  {groups?.map((group: any) => (
                    <SelectItem key={group.id} value={group.id.toString()}>
                      {group.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            
            <div>
              <Label className="text-sm font-medium text-fc-dark">Story Code</Label>
              <Select 
                value={selectedStoryCode} 
                onValueChange={setSelectedStoryCode}
                disabled={!selectedGroup}
              >
                <SelectTrigger className="w-full mt-1">
                  <SelectValue placeholder={selectedGroup ? "Select story code (optional)" : "Select group first"} />
                </SelectTrigger>
                <SelectContent>
                  {filteredStoryCodes.map((code: any) => (
                    <SelectItem key={code.id} value={code.id.toString()}>
                      {code.code} - {code.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            
            <div>
              <Label className="text-sm font-medium text-fc-dark">Credit Line</Label>
              <Input
                type="text"
                placeholder="Enter photo credit (optional)"
                value={creditLine}
                onChange={(e) => setCreditLine(e.target.value)}
                className="mt-1"
              />
            </div>
            
            <div className="flex items-center space-x-2">
              <Switch
                id="ai-tagging"
                checked={enableAiTagging}
                onCheckedChange={setEnableAiTagging}
              />
              <Label htmlFor="ai-tagging" className="text-sm text-fc-dark">
                Enable AI auto-tagging
              </Label>
            </div>
          </div>
        </div>
        
        {/* Actions - Fixed at bottom */}
        <div className="flex-shrink-0 flex justify-end space-x-3 pt-4 border-t mt-4">
          <Button variant="outline" onClick={handleClose} disabled={isUploading}>
            Cancel
          </Button>
          <Button 
            onClick={handleUpload} 
            disabled={!canUpload}
            className="bg-fc-blue hover:bg-blue-700"
          >
            {isUploading ? "Uploading..." : `Upload ${files.length} Photo${files.length !== 1 ? 's' : ''}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

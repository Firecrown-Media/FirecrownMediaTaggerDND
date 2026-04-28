import { Button } from "@/components/ui/button";
import { Search, Upload, Mail, FolderOpen, FileText } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import SearchInput from "@/components/search-input";
import firecrownLogo from "@assets/cropped-firecrown-icon_1752032179426.png";

interface TopNavigationProps {
  onUploadClick: () => void;
  onDriveSetupClick: () => void;
  onSearchChange: (search: string, immediate?: boolean) => void;
  onSearchKeyDown?: (e: React.KeyboardEvent) => void;
  searchValue: string;
}

export default function TopNavigation({ 
  onUploadClick, 
  onDriveSetupClick,
  onSearchChange,
  onSearchKeyDown,
  searchValue
}: TopNavigationProps) {
  const { toast } = useToast();

  const handleGmailImport = async () => {
    try {
      const response = await fetch("/api/gmail/auth-url");
      if (!response.ok) throw new Error("Failed to get Gmail auth URL");
      
      const { authUrl } = await response.json();
      window.open(authUrl, "_blank");
      
      toast({
        title: "Gmail Integration",
        description: "Please authorize Gmail access in the new window",
      });
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to start Gmail integration",
        variant: "destructive",
      });
    }
  };

  const bulkWriteIptcMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/photos/write-iptc-bulk", {
        method: "POST",
      });
      if (!response.ok) throw new Error("Failed to write IPTC tags");
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: "IPTC Tags Written",
        description: `Successfully updated ${data.processedCount} photos${data.failedCount > 0 ? `, ${data.failedCount} failed` : ''}`,
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to write IPTC tags to photos",
        variant: "destructive",
      });
    },
  });

  return (
    <nav className="bg-fc-surface border-b border-gray-200 px-6 py-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-4">
          <div className="flex items-center space-x-3">
            <img 
              src={firecrownLogo} 
              alt="Firecrown Logo" 
              className="w-8 h-8 object-contain"
            />
            <div className="flex flex-col leading-none">
              <div className="text-xs font-semibold text-fc-dark">Firecrown</div>
              <div className="text-xs font-semibold text-fc-dark">Image</div>
              <div className="text-xs font-semibold text-fc-dark">Recognition</div>
              <div className="text-xs font-semibold text-fc-dark">Engine</div>
            </div>
          </div>
          
          <div className="hidden md:flex items-center space-x-4">
            <Button onClick={onUploadClick} className="bg-fc-blue hover:bg-blue-700">
              <Upload className="mr-2" size={16} />
              Upload
            </Button>
            <Button 
              variant="outline" 
              onClick={handleGmailImport}
              className="border-gray-300 text-fc-dark hover:bg-gray-50"
            >
              <Mail className="mr-2" size={16} />
              Gmail Import
            </Button>
            <Button 
              variant="outline" 
              onClick={onDriveSetupClick}
              className="border-gray-300 text-fc-dark hover:bg-gray-50"
            >
              <FolderOpen className="mr-2" size={16} />
              Google Drive
            </Button>
            <Button 
              variant="outline" 
              onClick={() => bulkWriteIptcMutation.mutate()}
              disabled={bulkWriteIptcMutation.isPending}
              className="border-gray-300 text-fc-dark hover:bg-gray-50"
            >
              <FileText className="mr-2" size={16} />
              {bulkWriteIptcMutation.isPending ? "Writing IPTC..." : "Write IPTC to All"}
            </Button>
          </div>
        </div>
        
        <div className="flex items-center space-x-4">
          <div className="relative">
            <SearchInput
              onSearchChange={onSearchChange}
              onSearchKeyDown={onSearchKeyDown}
              searchValue={searchValue}
              placeholder="Search: tag:nebula story:telescope credit:NASA file:NGC"
              className="w-80 pr-16"
            />
            <Search className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
          </div>
          
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 bg-fc-orange rounded-full flex items-center justify-center">
              <span className="text-white text-sm font-medium">JD</span>
            </div>
            <span className="text-sm text-fc-dark">John Doe</span>
          </div>
        </div>
      </div>
    </nav>
  );
}

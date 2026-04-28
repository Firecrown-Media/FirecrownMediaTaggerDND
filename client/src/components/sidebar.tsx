import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Plane, Ship, Star, Train, Bot, Cog, AlertCircle, Clock, CheckCircle, XCircle, Grid, Shield, Trash2, Heart, Globe, Sailboat, Server } from "lucide-react";
import type { GroupWithCounts, StatusCount } from "@shared/schema";
import { useSmartRefresh } from "@/hooks/use-smart-refresh";

interface SidebarProps {
  onFilterChange: (filters: { groupId?: number; status?: string; aiProcessingStatus?: string; favored?: boolean }) => void;
  currentFilters: { groupId?: number; status?: string; aiProcessingStatus?: string; favored?: boolean };
  onViewChange?: (view: 'photos' | 'oauth-health' | 'file-sync') => void;
  currentView?: 'photos' | 'oauth-health' | 'file-sync';
}

export default function Sidebar({ onFilterChange, currentFilters, onViewChange, currentView = 'photos' }: SidebarProps) {
  // Smart refresh configurations for different types of data
  const groupRefresh = useSmartRefresh({
    baseInterval: 30000,      // 30 seconds when active
    idleInterval: 60000,      // 1 minute when idle
    idleThreshold: 30000      // Consider idle after 30 seconds
  });

  const statusRefresh = useSmartRefresh({
    baseInterval: 30000,      // 30 seconds when active
    idleInterval: 60000,      // 1 minute when idle
    idleThreshold: 30000      // Consider idle after 30 seconds
  });

  const aiProcessingRefresh = useSmartRefresh({
    baseInterval: 10000,      // 10 seconds when active (more frequent for AI status)
    idleInterval: 30000,      // 30 seconds when idle
    idleThreshold: 30000      // Consider idle after 30 seconds
  });

  const countsRefresh = useSmartRefresh({
    baseInterval: 60000,      // 1 minute when active (less critical)
    idleInterval: 120000,     // 2 minutes when idle
    idleThreshold: 30000      // Consider idle after 30 seconds
  });

  const { data: groups } = useQuery({
    queryKey: ["/api/groups"],
    queryFn: async () => {
      const response = await fetch("/api/groups");
      if (!response.ok) throw new Error("Failed to fetch groups");
      return response.json() as Promise<GroupWithCounts[]>;
    },
    ...groupRefresh,
  });

  const { data: statusCounts } = useQuery({
    queryKey: ["/api/statistics/status"],
    queryFn: async () => {
      const response = await fetch("/api/statistics/status");
      if (!response.ok) throw new Error("Failed to fetch status counts");
      return response.json() as Promise<StatusCount[]>;
    },
    ...statusRefresh,
  });

  const { data: aiProcessingCounts } = useQuery({
    queryKey: ["/api/statistics/ai-processing"],
    queryFn: async () => {
      const response = await fetch("/api/statistics/ai-processing");
      if (!response.ok) throw new Error("Failed to fetch AI processing counts");
      return response.json() as Promise<{ pending: number; processing: number; completed: number; failed: number }>;
    },
    ...aiProcessingRefresh,
  });

  const { data: trashCount } = useQuery({
    queryKey: ["/api/trash/count"],
    queryFn: async () => {
      const response = await fetch("/api/trash/count");
      if (!response.ok) throw new Error("Failed to fetch trash count");
      return response.json() as Promise<{ count: number }>;
    },
    ...countsRefresh,
  });

  const { data: favoritesCount } = useQuery({
    queryKey: ["/api/favorites/count"],
    queryFn: async () => {
      const response = await fetch("/api/favorites/count");
      if (!response.ok) throw new Error("Failed to fetch favorites count");
      return response.json() as Promise<{ count: number }>;
    },
    ...countsRefresh,
  });

  const getIcon = (code: string) => {
    switch (code) {
      case "AVN": return <Plane size={16} />;
      case "MAR": return <Sailboat size={16} />;
      case "ASY": return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
          {/* Planet circle */}
          <circle cx="8" cy="8" r="4" fill="currentColor" fillOpacity="0.8" />
          {/* Ring ellipse */}
          <ellipse cx="8" cy="8" rx="6" ry="2" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
      case "TRN": return <Train size={16} />;
      default: return <AlertCircle size={16} />;
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "needs_review": return <Clock size={16} className="text-yellow-500" />;
      case "in_progress": return <Cog size={16} className="text-blue-500" />;
      case "approved": return <CheckCircle size={16} className="text-green-500" />;
      case "rejected": return <XCircle size={16} className="text-red-500" />;
      default: return <AlertCircle size={16} className="text-gray-500" />;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "needs_review": return "bg-yellow-100 text-yellow-800";
      case "in_progress": return "bg-blue-100 text-blue-800";
      case "approved": return "bg-green-100 text-green-800";
      case "rejected": return "bg-red-100 text-red-800";
      default: return "bg-gray-100 text-gray-800";
    }
  };

  const formatStatusName = (status: string) => {
    switch (status) {
      case "needs_review": return "Needs Review";
      case "in_progress": return "In Progress";
      case "approved": return "Approved";
      case "rejected": return "Rejected";
      case "trashed": return "Trashed";
      default: return status.charAt(0).toUpperCase() + status.slice(1);
    }
  };

  return (
    <div className="w-64 bg-fc-surface border-r border-gray-200 flex flex-col h-full">
      {/* Navigation Section */}
      <div className="p-4 border-b border-gray-200 flex-shrink-0">
        <h3 className="text-sm font-medium text-gray-500 uppercase tracking-wider mb-3">Navigation</h3>
        <div className="space-y-1">
          <button
            onClick={() => onViewChange?.('photos')}
            className={cn(
              "w-full flex items-center space-x-2 p-2 rounded-lg transition-colors text-left",
              currentView === 'photos'
                ? "bg-fc-blue text-white" 
                : "hover:bg-gray-50 text-fc-dark"
            )}
          >
            <Grid size={16} />
            <span className="text-sm">Photos</span>
          </button>
          <button
            onClick={() => onViewChange?.('oauth-health')}
            className={cn(
              "w-full flex items-center space-x-2 p-2 rounded-lg transition-colors text-left",
              currentView === 'oauth-health'
                ? "bg-fc-blue text-white" 
                : "hover:bg-gray-50 text-fc-dark"
            )}
          >
            <Shield size={16} />
            <span className="text-sm">OAuth Health</span>
          </button>
          <button
            onClick={() => onViewChange?.('file-sync')}
            className={cn(
              "w-full flex items-center space-x-2 p-2 rounded-lg transition-colors text-left",
              currentView === 'file-sync'
                ? "bg-fc-blue text-white" 
                : "hover:bg-gray-50 text-fc-dark"
            )}
          >
            <Server size={16} />
            <span className="text-sm">File Sync</span>
          </button>
        </div>
      </div>

      {/* Scrollable Content - only show when in photos view */}
      {currentView === 'photos' && (
        <div className="flex-1 overflow-y-auto min-h-0">
          {/* Magazine Filters */}
          <div className="p-4">
            <h3 className="text-sm font-medium text-gray-500 uppercase tracking-wider mb-3">Groups</h3>
            <div className="space-y-2">
              {/* View All Option */}
              <div
                className={cn(
                  "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                  !currentFilters.groupId 
                    ? "bg-fc-blue text-white" 
                    : "hover:bg-gray-50"
                )}
                onClick={() => onFilterChange({ groupId: undefined })}
              >
                <div className="flex items-center space-x-2">
                  <div className="w-4 h-4 rounded border border-gray-300 flex items-center justify-center">
                    <div className="w-2 h-2 bg-current rounded-full"></div>
                  </div>
                  <span className="text-sm font-medium">View All</span>
                </div>
                <Badge 
                  variant="outline" 
                  className={cn(
                    "text-xs font-semibold",
                    !currentFilters.groupId 
                      ? "bg-white/90 text-gray-800 border-white/50 shadow-sm" 
                      : "bg-gray-100 text-gray-700 border-gray-200"
                  )}
                >
                  {(statusCounts || [])
                    .filter(s => s.status !== 'trashed')
                    .reduce((total, s) => total + s.count, 0)}
                </Badge>
              </div>

              {groups?.map((group) => (
                <div
                  key={group.id}
                  className={cn(
                    "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                    currentFilters.groupId === group.id
                      ? "bg-fc-blue text-white" 
                      : "hover:bg-gray-50"
                  )}
                  onClick={() => onFilterChange({ 
                    groupId: currentFilters.groupId === group.id ? undefined : group.id 
                  })}
                >
                  <div className="flex items-center space-x-2">
                    {getIcon(group.code)}
                    <span className="text-sm font-medium">{group.name}</span>
                  </div>
                  <Badge 
                    variant="outline" 
                    className={cn(
                      "text-xs font-semibold",
                      currentFilters.groupId === group.id 
                        ? "bg-white/90 text-gray-800 border-white/50 shadow-sm" 
                        : "bg-gray-100 text-gray-700 border-gray-200"
                    )}
                  >
                    {group.photoCount}
                  </Badge>
                </div>
              ))}
            </div>
          </div>

          <div className="p-4 border-t border-gray-200">
            <h3 className="text-sm font-medium text-gray-500 uppercase tracking-wider mb-3">Status</h3>
            <div className="space-y-2">
              {/* View All Statuses Option */}
              <div
                className={cn(
                  "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                  !currentFilters.status 
                    ? "bg-gray-100" 
                    : "hover:bg-gray-50"
                )}
                onClick={() => onFilterChange({ status: undefined })}
              >
                <div className="flex items-center space-x-2">
                  <div className="w-3 h-3 rounded-full bg-gray-400"></div>
                  <span className="text-sm text-fc-dark">All Statuses</span>
                </div>
                <Badge variant="outline" className="text-xs bg-gray-100">
                  {statusCounts?.reduce((total, statusCount) => total + statusCount.count, 0) || 0}
                </Badge>
              </div>

              {statusCounts?.map((statusCount) => (
                <div
                  key={statusCount.status}
                  className={cn(
                    "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                    currentFilters.status === statusCount.status
                      ? "bg-gray-100" 
                      : "hover:bg-gray-50"
                  )}
                  onClick={() => onFilterChange({ 
                    status: currentFilters.status === statusCount.status ? undefined : statusCount.status 
                  })}
                >
                  <div className="flex items-center space-x-2">
                    {getStatusIcon(statusCount.status)}
                    <span className="text-sm text-fc-dark">{formatStatusName(statusCount.status)}</span>
                  </div>
                  <Badge variant="outline" className="text-xs bg-gray-100">
                    {statusCount.count}
                  </Badge>
                </div>
              ))}
              
              {/* Favorites */}
              <div
                className={cn(
                  "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                  currentFilters.favored === true
                    ? "bg-red-100" 
                    : "hover:bg-gray-50"
                )}
                onClick={() => onFilterChange({ 
                  favored: currentFilters.favored === true ? undefined : true 
                })}
              >
                <div className="flex items-center space-x-2">
                  <Heart size={16} className="text-red-500" />
                  <span className="text-sm text-fc-dark">Favorites</span>
                </div>
                <Badge variant="outline" className="text-xs bg-gray-100">
                  {favoritesCount?.count || 0}
                </Badge>
              </div>
              
              {/* Trash */}
              <div
                className={cn(
                  "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                  currentFilters.status === "trashed"
                    ? "bg-gray-100" 
                    : "hover:bg-gray-50"
                )}
                onClick={() => onFilterChange({ 
                  status: currentFilters.status === "trashed" ? undefined : "trashed" 
                })}
              >
                <div className="flex items-center space-x-2">
                  <Trash2 size={16} className="text-gray-500" />
                  <span className="text-sm text-fc-dark">Trash</span>
                </div>
                <Badge variant="outline" className="text-xs bg-gray-100">
                  {trashCount?.count || 0}
                </Badge>
              </div>
            </div>
          </div>

          <div className="p-4 border-t border-gray-200">
            <h3 className="text-sm font-medium text-gray-500 uppercase tracking-wider mb-3">AI Processing</h3>
            <div className="space-y-2">
              <div 
                className={cn(
                  "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                  !currentFilters.aiProcessingStatus
                    ? "bg-gray-100" 
                    : "hover:bg-gray-50"
                )}
                onClick={() => onFilterChange({ aiProcessingStatus: undefined })}
              >
                <div className="flex items-center space-x-2">
                  <span className="text-sm text-fc-dark">All</span>
                </div>
                <Badge variant="outline" className="text-xs bg-gray-100">
                  {(aiProcessingCounts?.pending || 0) + (aiProcessingCounts?.processing || 0) + (aiProcessingCounts?.completed || 0) + (aiProcessingCounts?.failed || 0)}
                </Badge>
              </div>
              <div 
                className={cn(
                  "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                  currentFilters.aiProcessingStatus === "pending"
                    ? "bg-gray-100" 
                    : "hover:bg-gray-50"
                )}
                onClick={() => onFilterChange({ 
                  aiProcessingStatus: currentFilters.aiProcessingStatus === "pending" ? undefined : "pending" 
                })}
              >
                <div className="flex items-center space-x-2">
                  <Clock size={16} className="text-yellow-500" />
                  <span className="text-sm text-fc-dark">Pending</span>
                </div>
                <Badge variant="outline" className="text-xs bg-gray-100">
                  {aiProcessingCounts?.pending || 0}
                </Badge>
              </div>
              <div 
                className={cn(
                  "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                  currentFilters.aiProcessingStatus === "processing"
                    ? "bg-gray-100" 
                    : "hover:bg-gray-50"
                )}
                onClick={() => onFilterChange({ 
                  aiProcessingStatus: currentFilters.aiProcessingStatus === "processing" ? undefined : "processing" 
                })}
              >
                <div className="flex items-center space-x-2">
                  <Cog size={16} className={cn("text-fc-blue", (aiProcessingCounts?.processing || 0) > 0 && "animate-spin")} />
                  <span className="text-sm text-fc-dark">Processing</span>
                </div>
                <Badge variant="outline" className="text-xs bg-gray-100">
                  {aiProcessingCounts?.processing || 0}
                </Badge>
              </div>
              <div 
                className={cn(
                  "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                  currentFilters.aiProcessingStatus === "completed"
                    ? "bg-gray-100" 
                    : "hover:bg-gray-50"
                )}
                onClick={() => onFilterChange({ 
                  aiProcessingStatus: currentFilters.aiProcessingStatus === "completed" ? undefined : "completed" 
                })}
              >
                <div className="flex items-center space-x-2">
                  <CheckCircle size={16} className="text-fc-green" />
                  <span className="text-sm text-fc-dark">Completed</span>
                </div>
                <Badge variant="outline" className="text-xs bg-gray-100">
                  {aiProcessingCounts?.completed || 0}
                </Badge>
              </div>
              {(aiProcessingCounts?.failed || 0) > 0 && (
                <div 
                  className={cn(
                    "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors",
                    currentFilters.aiProcessingStatus === "failed"
                      ? "bg-gray-100" 
                      : "hover:bg-gray-50"
                  )}
                  onClick={() => onFilterChange({ 
                    aiProcessingStatus: currentFilters.aiProcessingStatus === "failed" ? undefined : "failed" 
                  })}
                >
                  <div className="flex items-center space-x-2">
                    <XCircle size={16} className="text-red-500" />
                    <span className="text-sm text-fc-dark">Failed</span>
                  </div>
                  <Badge variant="outline" className="text-xs bg-red-50 text-red-700">
                    {aiProcessingCounts?.failed || 0}
                  </Badge>
                </div>
              )}
            </div>
          </div>


        </div>
      )}
    </div>
  );
}
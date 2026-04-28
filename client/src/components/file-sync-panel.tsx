import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Download, RefreshCw, AlertCircle, CheckCircle, Server } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";

interface SyncStatus {
  totalPhotos: number;
  presentFiles: number;
  missingFiles: number;
  needsSync: boolean;
}

export function FileSyncPanel() {
  const [deploymentUrl, setDeploymentUrl] = useState("https://fire.firecrown.com");
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: syncStatus, isLoading: statusLoading, refetch: refetchStatus } = useQuery({
    queryKey: ["/api/sync/status"],
    queryFn: async () => {
      const response = await fetch("/api/sync/status");
      if (!response.ok) throw new Error("Failed to fetch sync status");
      return response.json() as Promise<SyncStatus>;
    },
    refetchInterval: 5000, // Auto-refresh every 5 seconds
  });

  const setUrlMutation = useMutation({
    mutationFn: async (url: string) => {
      const response = await apiRequest("POST", "/api/sync/set-deployment-url", {
        deploymentUrl: url
      });
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Success",
        description: "Deployment URL updated successfully",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update deployment URL",
        variant: "destructive",
      });
    },
  });

  const syncMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/sync/missing-photos");
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Sync Complete",
        description: data.message,
      });
      refetchStatus();
      queryClient.invalidateQueries({ queryKey: ["/api/photos"] });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to sync photos",
        variant: "destructive",
      });
    },
  });

  const handleSetUrl = () => {
    if (deploymentUrl.trim()) {
      setUrlMutation.mutate(deploymentUrl.trim());
    }
  };

  const handleSyncPhotos = () => {
    syncMutation.mutate();
  };

  return (
    <Card className="w-full max-w-2xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Server size={20} />
          File Sync from Deployment
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Deployment URL Configuration */}
        <div className="space-y-2">
          <Label htmlFor="deployment-url">Deployment URL</Label>
          <div className="flex gap-2">
            <Input
              id="deployment-url"
              type="url"
              placeholder="https://your-app.replit.app"
              value={deploymentUrl}
              onChange={(e) => setDeploymentUrl(e.target.value)}
              className="flex-1"
            />
            <Button 
              onClick={handleSetUrl}
              disabled={setUrlMutation.isPending || !deploymentUrl.trim()}
            >
              Set URL
            </Button>
          </div>
          <p className="text-xs text-gray-500">
            Enter your deployed app URL to sync photos from production to development
          </p>
        </div>

        {/* Sync Status */}
        <div className="space-y-3">
          <h4 className="text-sm font-medium">Sync Status</h4>
          
          {statusLoading ? (
            <div className="flex items-center gap-2 text-gray-500">
              <RefreshCw size={16} className="animate-spin" />
              Checking status...
            </div>
          ) : syncStatus ? (
            <div className="grid grid-cols-3 gap-4">
              <div className="text-center">
                <div className="text-2xl font-bold text-blue-600">{syncStatus.totalPhotos}</div>
                <div className="text-xs text-gray-500">Total Photos</div>
              </div>
              <div className="text-center">
                <div className="text-2xl font-bold text-green-600">{syncStatus.presentFiles}</div>
                <div className="text-xs text-gray-500">Present Locally</div>
              </div>
              <div className="text-center">
                <div className="text-2xl font-bold text-red-600">{syncStatus.missingFiles}</div>
                <div className="text-xs text-gray-500">Missing Files</div>
              </div>
            </div>
          ) : (
            <div className="text-gray-500">Unable to load status</div>
          )}

          {syncStatus?.needsSync && (
            <div className="flex items-center gap-2 p-3 bg-orange-50 border border-orange-200 rounded-md">
              <AlertCircle size={16} className="text-orange-600" />
              <span className="text-sm text-orange-800">
                {syncStatus.missingFiles} photos need to be synced from deployment
              </span>
            </div>
          )}

          {syncStatus && !syncStatus.needsSync && syncStatus.totalPhotos > 0 && (
            <div className="flex items-center gap-2 p-3 bg-green-50 border border-green-200 rounded-md">
              <CheckCircle size={16} className="text-green-600" />
              <span className="text-sm text-green-800">
                All photos are present locally
              </span>
            </div>
          )}
        </div>

        {/* Sync Actions */}
        <div className="space-y-3">
          <div className="flex gap-2">
            <Button
              onClick={handleSyncPhotos}
              disabled={syncMutation.isPending || !syncStatus?.needsSync}
              className="flex-1"
            >
              {syncMutation.isPending ? (
                <>
                  <RefreshCw size={16} className="animate-spin mr-2" />
                  Syncing...
                </>
              ) : (
                <>
                  <Download size={16} className="mr-2" />
                  Sync Missing Photos
                </>
              )}
            </Button>
            
            <Button
              variant="outline"
              onClick={() => refetchStatus()}
              disabled={statusLoading}
            >
              <RefreshCw size={16} className={statusLoading ? "animate-spin" : ""} />
            </Button>
          </div>

          {!syncStatus?.needsSync && (
            <p className="text-xs text-gray-500 text-center">
              No photos need syncing. Upload photos to your deployed app to test sync functionality.
            </p>
          )}
        </div>

        {/* Instructions */}
        <div className="p-4 bg-blue-50 border border-blue-200 rounded-md">
          <h5 className="text-sm font-medium text-blue-900 mb-2">How it works:</h5>
          <ul className="text-xs text-blue-800 space-y-1">
            <li>• Set your deployment URL above</li>
            <li>• Upload photos to your deployed app (they'll be saved to database)</li>
            <li>• Use "Sync Missing Photos" to download files to development server</li>
            <li>• Both environments will share the same database but sync files as needed</li>
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
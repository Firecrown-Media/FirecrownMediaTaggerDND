import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CheckCircle, XCircle, ExternalLink, FolderOpen, Loader2, ChevronRight, Home, ArrowLeft, AlertTriangle, Plus, Users } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { queryClient } from '@/lib/queryClient';

interface DriveSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface DriveAuth {
  accessToken: string;
  refreshToken: string;
}

interface DriveFolder {
  id: string;
  name: string;
  parentId?: string;
  isBackupFolder?: boolean;
  isShared?: boolean;
}

export default function DriveSetupModal({ isOpen, onClose }: DriveSetupModalProps) {
  const [authStep, setAuthStep] = useState<'auth' | 'folders' | 'watch'>('auth');
  const [driveAuth, setDriveAuth] = useState<DriveAuth | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('');
  const [selectedFolderName, setSelectedFolderName] = useState<string>('');
  const [authCode, setAuthCode] = useState('');
  const [isConnected, setIsConnected] = useState(false);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState<Array<{id: string; name: string}>>([]);
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const { toast } = useToast();

  // Get Drive auth URL
  const { data: authUrlData } = useQuery({
    queryKey: ['/api/drive/auth-url'],
    enabled: authStep === 'auth',
  });
  
  const authUrl = authUrlData?.authUrl;

  // Get Drive folders
  const { data: folders, isLoading: foldersLoading } = useQuery({
    queryKey: ['/api/drive/folders', currentFolderId],
    queryFn: async () => {
      if (!driveAuth) return [];
      const response = await fetch('/api/drive/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...driveAuth, parentFolderId: currentFolderId }),
      });
      if (!response.ok) throw new Error('Failed to fetch folders');
      return response.json();
    },
    enabled: authStep === 'folders' && !!driveAuth,
  });

  // Authenticate with Drive
  const authMutation = useMutation({
    mutationFn: async (code: string) => {
      const response = await fetch('/api/drive/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Authentication failed');
      }
      return response.json();
    },
    onSuccess: (tokens) => {
      setDriveAuth(tokens);
      testConnection(tokens);
    },
    onError: (error: Error) => {
      console.error('Drive auth error:', error);
      toast({
        title: 'Authentication Failed',
        description: error.message.includes('invalid_grant') 
          ? 'Authorization code expired. Please get a new authorization code and try again.'
          : 'Please check your authorization code and try again.',
        variant: 'destructive',
      });
    },
  });

  // Test Drive connection
  const testConnection = async (auth: DriveAuth) => {
    try {
      const response = await fetch('/api/drive/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(auth),
      });
      const result = await response.json();
      setIsConnected(result.connected);
      if (result.connected) {
        setAuthStep('folders');
        toast({
          title: 'Connected to Google Drive',
          description: 'Successfully authenticated with your Google Drive account.',
        });
      }
    } catch (error) {
      toast({
        title: 'Connection Test Failed',
        description: 'Unable to verify Google Drive connection.',
        variant: 'destructive',
      });
    }
  };

  // Setup folder watch
  const watchMutation = useMutation({
    mutationFn: async (folderId: string) => {
      if (!driveAuth) throw new Error('Not authenticated');
      const response = await fetch('/api/drive/watch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...driveAuth, folderId }),
      });
      if (!response.ok) throw new Error('Failed to setup folder watch');
      return response.json();
    },
    onSuccess: (result) => {
      toast({
        title: 'Folder Watch Setup',
        description: `Successfully monitoring folder for new photos. Watch expires: ${new Date(parseInt(result.expiration)).toLocaleString()}`,
      });
      setAuthStep('watch');
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
    },
    onError: () => {
      toast({
        title: 'Setup Failed',
        description: 'Unable to setup folder monitoring. Please try again.',
        variant: 'destructive',
      });
    },
  });

  const handleAuthCodeSubmit = () => {
    if (!authCode.trim()) {
      toast({
        title: 'Authorization Code Required',
        description: 'Please enter the authorization code from Google.',
        variant: 'destructive',
      });
      return;
    }
    authMutation.mutate(authCode);
  };

  const handleFolderWatch = () => {
    if (!selectedFolderId) {
      toast({
        title: 'Folder Selection Required',
        description: 'Please select a folder to monitor.',
        variant: 'destructive',
      });
      return;
    }
    watchMutation.mutate(selectedFolderId);
  };

  const navigateToFolder = (folderId: string, folderName: string) => {
    setCurrentFolderId(folderId);
    setFolderPath([...folderPath, { id: folderId, name: folderName }]);
  };

  const navigateUp = () => {
    if (folderPath.length === 0) return;
    const newPath = folderPath.slice(0, -1);
    setFolderPath(newPath);
    setCurrentFolderId(newPath.length > 0 ? newPath[newPath.length - 1].id : null);
  };

  const navigateToRoot = () => {
    setCurrentFolderId(null);
    setFolderPath([]);
  };

  const selectFolder = (folderId: string, folderName: string) => {
    setSelectedFolderId(folderId);
    setSelectedFolderName(folderName);
  };

  // Create new folder
  const createFolderMutation = useMutation({
    mutationFn: async (name: string) => {
      if (!driveAuth) throw new Error('Not authenticated');
      const response = await fetch('/api/drive/create-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          ...driveAuth, 
          name, 
          parentFolderId: currentFolderId 
        }),
      });
      if (!response.ok) throw new Error('Failed to create folder');
      return response.json();
    },
    onSuccess: (folder) => {
      toast({
        title: 'Folder Created',
        description: `Successfully created folder "${folder.name}"`,
      });
      setShowCreateFolder(false);
      setNewFolderName('');
      queryClient.invalidateQueries({ queryKey: ['/api/drive/folders', currentFolderId] });
    },
    onError: (error: Error) => {
      toast({
        title: 'Creation Failed',
        description: error.message,
        variant: 'destructive',
      });
    },
  });

  const handleCreateFolder = () => {
    if (!newFolderName.trim()) {
      toast({
        title: 'Folder Name Required',
        description: 'Please enter a folder name.',
        variant: 'destructive',
      });
      return;
    }
    createFolderMutation.mutate(newFolderName);
  };

  // Manual import mutation
  const importMutation = useMutation({
    mutationFn: async () => {
      if (!driveAuth || !selectedFolderId) throw new Error('Not authenticated or no folder selected');
      const response = await fetch('/api/drive/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...driveAuth, folderId: selectedFolderId }),
      });
      if (!response.ok) throw new Error('Failed to import photos');
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: 'Import Complete',
        description: 'Successfully imported photos from your Google Drive folder.',
      });
      queryClient.invalidateQueries({ queryKey: ['/api/photos'] });
    },
    onError: () => {
      toast({
        title: 'Import Failed',
        description: 'Unable to import photos. Please try again.',
        variant: 'destructive',
      });
    },
  });

  const reset = () => {
    setAuthStep('auth');
    setDriveAuth(null);
    setSelectedFolderId('');
    setSelectedFolderName('');
    setAuthCode('');
    setIsConnected(false);
    setCurrentFolderId(null);
    setFolderPath([]);
    setShowCreateFolder(false);
    setNewFolderName('');
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Google Drive Photo Import Setup</DialogTitle>
        </DialogHeader>

        <div className="space-y-6">
          {/* Progress indicators */}
          <div className="flex items-center space-x-4">
            <div className={`flex items-center space-x-2 ${authStep === 'auth' ? 'text-fc-blue' : isConnected ? 'text-green-600' : 'text-gray-400'}`}>
              {isConnected ? <CheckCircle size={20} /> : <div className="w-5 h-5 rounded-full border-2 border-current" />}
              <span className="text-sm font-medium">Authentication</span>
            </div>
            <div className={`flex items-center space-x-2 ${authStep === 'folders' ? 'text-fc-blue' : authStep === 'watch' ? 'text-green-600' : 'text-gray-400'}`}>
              {authStep === 'watch' ? <CheckCircle size={20} /> : <div className="w-5 h-5 rounded-full border-2 border-current" />}
              <span className="text-sm font-medium">Folder Selection</span>
            </div>
            <div className={`flex items-center space-x-2 ${authStep === 'watch' ? 'text-green-600' : 'text-gray-400'}`}>
              {authStep === 'watch' ? <CheckCircle size={20} /> : <div className="w-5 h-5 rounded-full border-2 border-current" />}
              <span className="text-sm font-medium">Watch Setup</span>
            </div>
          </div>

          {/* Authentication Step */}
          {authStep === 'auth' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center space-x-2">
                  <ExternalLink size={20} />
                  <span>Authenticate with Google Drive</span>
                </CardTitle>
                <CardDescription>
                  Connect your Google Drive account to enable automatic photo imports from watched folders.
                  <div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded-md">
                    <p className="text-sm text-blue-800 font-medium">ℹ️ Replit Environment Setup</p>
                    <p className="text-sm text-blue-700 mt-1">
                      Add this redirect URI to your Google Cloud Console: <br/>
                      <code className="bg-blue-100 px-1 rounded text-xs">https://92fe93b9-50b5-43b5-8676-d57f5dab59f8-00-pesqsvhlakp0.kirk.replit.dev/auth/google/callback</code>
                    </p>
                  </div>
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-col space-y-3">
                  <Label>Step 1: Visit Google Auth</Label>
                  <Button
                    variant="outline"
                    onClick={() => {
                      console.log('Auth URL:', authUrl);
                      if (authUrl) {
                        console.log('Opening URL in new tab...');
                        const opened = window.open(authUrl, '_blank');
                        if (!opened) {
                          alert('Popup blocked! Please allow popups for this site or copy the URL manually: ' + authUrl);
                        }
                      } else {
                        console.error('No auth URL available');
                      }
                    }}
                    disabled={!authUrl}
                    className="w-fit"
                  >
                    <ExternalLink size={16} className="mr-2" />
                    Open Google Authorization
                  </Button>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="authCode">Step 2: Enter Authorization Code</Label>
                  <div className="text-sm text-orange-600 mb-2">
                    ⚠️ Authorization codes expire in 60 seconds. Copy and paste immediately!
                  </div>
                  <Input
                    id="authCode"
                    value={authCode}
                    onChange={(e) => setAuthCode(e.target.value)}
                    placeholder="Paste the authorization code here"
                  />
                </div>

                <Button
                  onClick={handleAuthCodeSubmit}
                  disabled={authMutation.isPending || !authCode.trim()}
                  className="w-full"
                >
                  {authMutation.isPending ? (
                    <>
                      <Loader2 size={16} className="mr-2 animate-spin" />
                      Authenticating...
                    </>
                  ) : (
                    'Connect to Google Drive'
                  )}
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Folder Selection Step */}
          {authStep === 'folders' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center space-x-2">
                  <FolderOpen size={20} />
                  <span>Select Watch Folder</span>
                </CardTitle>
                <CardDescription>
                  Choose a Google Drive folder to monitor for new photo uploads.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-3">
                  <Label>Browse Google Drive Folders</Label>
                  <div className="text-xs text-gray-600 bg-gray-50 p-2 rounded border">
                    <strong>Legend:</strong> <span className="text-blue-600">Blue = Personal</span>, <span className="text-green-600">Green = Shared</span>, <span className="text-orange-600">Orange = Backup folders</span>
                  </div>
                  
                  {/* Breadcrumb Navigation */}
                  <div className="flex items-center space-x-1 text-sm text-gray-600 bg-gray-50 p-2 rounded">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={navigateToRoot}
                      className="h-6 px-2"
                    >
                      <Home size={14} />
                    </Button>
                    {folderPath.map((folder, index) => (
                      <div key={folder.id} className="flex items-center space-x-1">
                        <ChevronRight size={14} />
                        <span className="truncate max-w-24">{folder.name}</span>
                      </div>
                    ))}
                  </div>

                  {/* Create New Folder Button */}
                  <div className="flex justify-end">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShowCreateFolder(true)}
                      className="flex items-center space-x-1"
                    >
                      <Plus size={14} />
                      <span>Create New Folder</span>
                    </Button>
                  </div>

                  {/* Create Folder Form */}
                  {showCreateFolder && (
                    <div className="bg-blue-50 border border-blue-200 rounded-md p-3 space-y-3">
                      <div className="flex items-center space-x-2">
                        <FolderOpen size={16} className="text-blue-600" />
                        <Label className="text-sm font-medium text-blue-800">Create New Folder</Label>
                      </div>
                      <div className="space-y-2">
                        <Input
                          placeholder="Enter folder name"
                          value={newFolderName}
                          onChange={(e) => setNewFolderName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleCreateFolder();
                            if (e.key === 'Escape') setShowCreateFolder(false);
                          }}
                        />
                        <div className="flex space-x-2">
                          <Button
                            size="sm"
                            onClick={handleCreateFolder}
                            disabled={createFolderMutation.isPending || !newFolderName.trim()}
                          >
                            {createFolderMutation.isPending ? (
                              <>
                                <Loader2 size={12} className="mr-1 animate-spin" />
                                Creating...
                              </>
                            ) : (
                              'Create'
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setShowCreateFolder(false);
                              setNewFolderName('');
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Folder Browser */}
                  <div className="border rounded-md max-h-64 overflow-y-auto">
                    {foldersLoading ? (
                      <div className="flex items-center justify-center py-8">
                        <Loader2 size={16} className="animate-spin mr-2" />
                        <span className="text-sm text-gray-500">Loading folders...</span>
                      </div>
                    ) : (
                      <div className="divide-y">
                        {/* Back Button */}
                        {folderPath.length > 0 && (
                          <div
                            className="flex items-center space-x-2 p-3 hover:bg-gray-50 cursor-pointer"
                            onClick={navigateUp}
                          >
                            <ArrowLeft size={16} className="text-gray-500" />
                            <span className="text-sm text-gray-600">Back to parent folder</span>
                          </div>
                        )}
                        
                        {/* Folder List */}
                        {folders?.map((folder: DriveFolder) => (
                          <div
                            key={folder.id}
                            className={`flex items-center justify-between p-3 hover:bg-gray-50 cursor-pointer ${
                              folder.isBackupFolder ? 'bg-orange-50 border-l-4 border-orange-200' : ''
                            }`}
                          >
                            <div 
                              className="flex items-center space-x-2 flex-1"
                              onClick={() => navigateToFolder(folder.id, folder.name)}
                            >
                              <FolderOpen size={16} className={folder.isBackupFolder ? "text-orange-500" : folder.isShared ? "text-green-500" : "text-blue-500"} />
                              <span className="text-sm truncate">{folder.name}</span>
                              {folder.isBackupFolder && (
                                <div className="flex items-center space-x-1">
                                  <AlertTriangle size={12} className="text-orange-500" />
                                  <span className="text-xs text-orange-600">Backup</span>
                                </div>
                              )}
                              {folder.isShared && !folder.isBackupFolder && (
                                <div className="flex items-center space-x-1">
                                  <Users size={12} className="text-green-500" />
                                  <span className="text-xs text-green-600">Shared</span>
                                </div>
                              )}
                              <ChevronRight size={14} className="text-gray-400" />
                            </div>
                            <Button
                              variant={selectedFolderId === folder.id ? "default" : "outline"}
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                selectFolder(folder.id, folder.name);
                              }}
                              className="ml-2"
                            >
                              {selectedFolderId === folder.id ? 'Selected' : 'Select'}
                            </Button>
                          </div>
                        ))}
                        
                        {folders?.length === 0 && (
                          <div className="p-8 text-center text-gray-500">
                            <FolderOpen size={32} className="mx-auto mb-2 text-gray-300" />
                            <p className="text-sm">No folders found in this location</p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Selected Folder Display */}
                  {selectedFolderId && (
                    <div className="bg-blue-50 border border-blue-200 rounded-md p-3">
                      <div className="flex items-center space-x-2">
                        <FolderOpen size={16} className="text-blue-600" />
                        <span className="text-sm font-medium text-blue-800">
                          Selected: {selectedFolderName}
                        </span>
                      </div>
                      <p className="text-xs text-blue-600 mt-1">
                        This folder will be monitored for new photo uploads
                      </p>
                    </div>
                  )}
                </div>

                <Button
                  onClick={handleFolderWatch}
                  disabled={watchMutation.isPending || !selectedFolderId}
                  className="w-full"
                >
                  {watchMutation.isPending ? (
                    <>
                      <Loader2 size={16} className="mr-2 animate-spin" />
                      Setting up watch...
                    </>
                  ) : (
                    'Start Monitoring Folder'
                  )}
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Watch Setup Complete */}
          {authStep === 'watch' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center space-x-2 text-green-600">
                  <CheckCircle size={20} />
                  <span>Google Drive Import Active</span>
                </CardTitle>
                <CardDescription>
                  Your selected folder is now being monitored for new photo uploads.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                  <h4 className="font-medium text-green-800 mb-2">What happens next:</h4>
                  <ul className="text-sm text-green-700 space-y-1">
                    <li>• New photos added to your selected folder will be automatically imported</li>
                    <li>• Photos will be tagged with source "Google Drive"</li>
                    <li>• AI processing will begin automatically for each imported photo</li>
                    <li>• You'll see new photos appear in your photo grid</li>
                  </ul>
                </div>

                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                  <h4 className="font-medium text-blue-800 mb-2">Import Existing Photos</h4>
                  <p className="text-sm text-blue-700 mb-3">
                    The folder watch only imports NEW photos added after setup. Click below to import photos that are already in the folder.
                  </p>
                  <Button 
                    onClick={() => importMutation.mutate()}
                    disabled={importMutation.isPending}
                    variant="outline"
                    className="w-full"
                    data-testid="button-import-existing"
                  >
                    {importMutation.isPending ? (
                      <>
                        <Loader2 size={16} className="mr-2 animate-spin" />
                        Importing...
                      </>
                    ) : (
                      'Import Existing Photos Now'
                    )}
                  </Button>
                </div>

                <div className="flex space-x-3">
                  <Button onClick={onClose} className="flex-1" data-testid="button-done">
                    Done
                  </Button>
                  <Button variant="outline" onClick={reset} data-testid="button-setup-another">
                    Setup Another Folder
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
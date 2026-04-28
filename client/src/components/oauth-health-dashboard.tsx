import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Progress } from '@/components/ui/progress';
import { RefreshCw, AlertTriangle, CheckCircle, XCircle, Clock, Shield } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import OAuthStatusExplanation from './oauth-status-explanation';

interface TokenHealth {
  service: 'gmail' | 'drive';
  isConnected: boolean;
  hasValidTokens: boolean;
  accessTokenExpiry?: string;
  refreshTokenValid: boolean;
  lastRefresh?: string;
  connectionDate?: string;
  errorMessage?: string;
  permissions?: string[];
  userEmail?: string;
}

interface TokenStatus {
  gmail: TokenHealth;
  drive: TokenHealth;
  overallHealth: 'healthy' | 'warning' | 'critical';
}

export default function OAuthHealthDashboard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Fetch token health status
  const { data: tokenStatus, isLoading, error } = useQuery<TokenStatus>({
    queryKey: ['/api/oauth/health'],
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  // Refresh token mutation
  const refreshTokenMutation = useMutation({
    mutationFn: async (service: 'gmail' | 'drive') => {
      const response = await fetch(`/api/${service}/refresh-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`Failed to refresh ${service} token`);
      }
      return response.json();
    },
    onSuccess: (data, service) => {
      toast({
        title: 'Token Refreshed',
        description: `${service.toUpperCase()} token successfully refreshed`,
      });
      queryClient.invalidateQueries({ queryKey: ['/api/oauth/health'] });
    },
    onError: (error: Error, service) => {
      toast({
        title: 'Refresh Failed',
        description: `Failed to refresh ${service.toUpperCase()} token: ${error.message}`,
        variant: 'destructive',
      });
    },
  });

  // Test connection mutation
  const testConnectionMutation = useMutation({
    mutationFn: async (service: 'gmail' | 'drive') => {
      const response = await fetch(`/api/${service}/test-connection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`Connection test failed for ${service}`);
      }
      return response.json();
    },
    onSuccess: (data, service) => {
      toast({
        title: 'Connection Test Successful',
        description: `${service.toUpperCase()} connection is working properly`,
      });
      queryClient.invalidateQueries({ queryKey: ['/api/oauth/health'] });
    },
    onError: (error: Error, service) => {
      toast({
        title: 'Connection Test Failed',
        description: `${service.toUpperCase()} connection test failed: ${error.message}`,
        variant: 'destructive',
      });
    },
  });

  const getHealthColor = (health: 'healthy' | 'warning' | 'critical') => {
    switch (health) {
      case 'healthy': return 'text-green-600';
      case 'warning': return 'text-yellow-600';
      case 'critical': return 'text-red-600';
      default: return 'text-gray-600';
    }
  };

  const getHealthIcon = (health: 'healthy' | 'warning' | 'critical') => {
    switch (health) {
      case 'healthy': return <CheckCircle className="h-5 w-5 text-green-600" />;
      case 'warning': return <AlertTriangle className="h-5 w-5 text-yellow-600" />;
      case 'critical': return <XCircle className="h-5 w-5 text-red-600" />;
      default: return <Clock className="h-5 w-5 text-gray-600" />;
    }
  };

  const getTokenExpiry = (expiryString?: string) => {
    if (!expiryString) return null;
    
    const expiry = new Date(expiryString);
    const now = new Date();
    const diffMs = expiry.getTime() - now.getTime();
    const diffMinutes = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMinutes / 60);
    
    if (diffMinutes < 0) return { text: 'Expired', color: 'text-red-600' };
    if (diffMinutes < 15) return { text: `${diffMinutes}m`, color: 'text-red-600' };
    if (diffHours < 1) return { text: `${diffMinutes}m`, color: 'text-yellow-600' };
    if (diffHours < 24) return { text: `${diffHours}h`, color: 'text-green-600' };
    
    const diffDays = Math.floor(diffHours / 24);
    return { text: `${diffDays}d`, color: 'text-green-600' };
  };

  const getTokenProgress = (expiryString?: string) => {
    if (!expiryString) return 0;
    
    const expiry = new Date(expiryString);
    const now = new Date();
    const diffMs = expiry.getTime() - now.getTime();
    const totalMs = 60 * 60 * 1000; // 1 hour total lifespan
    
    return Math.max(0, Math.min(100, (diffMs / totalMs) * 100));
  };

  const renderServiceCard = (service: 'gmail' | 'drive', health: TokenHealth) => {
    const expiry = getTokenExpiry(health.accessTokenExpiry);
    const progress = getTokenProgress(health.accessTokenExpiry);

    return (
      <Card key={service} className="relative">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg capitalize flex items-center gap-2">
              <Shield className="h-5 w-5" />
              {service === 'gmail' ? 'Gmail' : 'Google Drive'}
            </CardTitle>
            <div className="flex items-center gap-2">
              {health.isConnected ? (
                <Badge variant="default" className="bg-green-100 text-green-800">
                  Connected
                </Badge>
              ) : (
                <Badge variant="destructive">
                  Disconnected
                </Badge>
              )}
            </div>
          </div>
          {health.userEmail && (
            <CardDescription className="text-sm text-gray-600">
              {health.userEmail}
            </CardDescription>
          )}
        </CardHeader>
        
        <CardContent className="space-y-4">
          {/* Token Status */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span>Access Token</span>
              {expiry && (
                <span className={expiry.color}>{expiry.text}</span>
              )}
            </div>
            {health.accessTokenExpiry && (
              <Progress value={progress} className="h-2" />
            )}
          </div>

          {/* Refresh Token Status */}
          <div className="flex items-center justify-between text-sm">
            <span>Refresh Token</span>
            {health.refreshTokenValid ? (
              <CheckCircle className="h-4 w-4 text-green-600" />
            ) : (
              <XCircle className="h-4 w-4 text-red-600" />
            )}
          </div>

          {/* Connection Date */}
          {health.connectionDate && (
            <div className="flex items-center justify-between text-sm">
              <span>Connected</span>
              <span className="text-gray-600">
                {new Date(health.connectionDate).toLocaleDateString()}
              </span>
            </div>
          )}

          {/* Last Refresh */}
          {health.lastRefresh && (
            <div className="flex items-center justify-between text-sm">
              <span>Last Refresh</span>
              <span className="text-gray-600">
                {new Date(health.lastRefresh).toLocaleTimeString()}
              </span>
            </div>
          )}

          {/* Permissions */}
          {health.permissions && health.permissions.length > 0 && (
            <div className="space-y-2">
              <span className="text-sm font-medium">Permissions</span>
              <div className="flex flex-wrap gap-1">
                {health.permissions.map((permission, index) => (
                  <Badge key={index} variant="outline" className="text-xs">
                    {permission}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Error Message */}
          {health.errorMessage && (
            <Alert className="border-red-200 bg-red-50">
              <AlertTriangle className="h-4 w-4 text-red-600" />
              <AlertDescription className="text-red-800">
                {health.errorMessage}
              </AlertDescription>
            </Alert>
          )}

          {/* Action Buttons */}
          <div className="flex gap-2 pt-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => testConnectionMutation.mutate(service)}
              disabled={testConnectionMutation.isPending}
              className="flex items-center gap-1"
            >
              <Shield className="h-3 w-3" />
              Test
            </Button>
            
            {health.isConnected && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => refreshTokenMutation.mutate(service)}
                disabled={refreshTokenMutation.isPending}
                className="flex items-center gap-1"
              >
                <RefreshCw className="h-3 w-3" />
                Refresh
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>OAuth Token Health</CardTitle>
          <CardDescription>Loading token status...</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="animate-pulse space-y-4">
            <div className="h-4 bg-gray-200 rounded w-3/4"></div>
            <div className="h-4 bg-gray-200 rounded w-1/2"></div>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>OAuth Token Health</CardTitle>
          <CardDescription>Error loading token status</CardDescription>
        </CardHeader>
        <CardContent>
          <Alert className="border-red-200 bg-red-50">
            <AlertTriangle className="h-4 w-4 text-red-600" />
            <AlertDescription className="text-red-800">
              Failed to load OAuth token status. Please check your connection.
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Status Explanation */}
      <OAuthStatusExplanation />
      
      {/* Overall Health Summary */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                OAuth Token Health
                {tokenStatus && getHealthIcon(tokenStatus.overallHealth)}
              </CardTitle>
              <CardDescription>
                Monitor and manage your OAuth token status
              </CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => queryClient.invalidateQueries({ queryKey: ['/api/oauth/health'] })}
              className="flex items-center gap-1"
            >
              <RefreshCw className="h-3 w-3" />
              Refresh All
            </Button>
          </div>
        </CardHeader>
        
        {tokenStatus && (
          <CardContent>
            <div className={`text-lg font-medium ${getHealthColor(tokenStatus.overallHealth)}`}>
              System Status: {tokenStatus.overallHealth.charAt(0).toUpperCase() + tokenStatus.overallHealth.slice(1)}
            </div>
          </CardContent>
        )}
      </Card>

      {/* Service Cards */}
      {tokenStatus && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {renderServiceCard('gmail', tokenStatus.gmail)}
          {renderServiceCard('drive', tokenStatus.drive)}
        </div>
      )}
    </div>
  );
}
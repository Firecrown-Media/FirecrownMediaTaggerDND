import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';

// In-memory storage for OAuth credentials (in production, this would be in a database)
interface StoredCredentials {
  accessToken: string;
  refreshToken: string;
  expiry: number;
  scope: string[];
  userEmail?: string;
  connectedAt: Date;
  lastRefresh?: Date;
}

const credentials = new Map<string, StoredCredentials>();

// OAuth2 clients
const gmailOAuth2Client = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

const driveOAuth2Client = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

export interface TokenHealth {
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

export interface TokenStatus {
  gmail: TokenHealth;
  drive: TokenHealth;
  overallHealth: 'healthy' | 'warning' | 'critical';
}

// Store credentials for a service
export function storeCredentials(service: 'gmail' | 'drive', tokens: any, userEmail?: string) {
  credentials.set(service, {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiry: tokens.expiry_date || Date.now() + (3600 * 1000), // Default 1 hour
    scope: tokens.scope ? tokens.scope.split(' ') : [],
    userEmail,
    connectedAt: new Date(),
  });
}

// Get stored credentials for a service
export function getStoredCredentials(service: 'gmail' | 'drive'): StoredCredentials | undefined {
  return credentials.get(service);
}

// Check if access token is expired
function isTokenExpired(expiry: number): boolean {
  return Date.now() >= expiry - (5 * 60 * 1000); // Consider expired 5 minutes before actual expiry
}

// Check if access token is expiring soon
function isTokenExpiringSoon(expiry: number): boolean {
  return Date.now() >= expiry - (15 * 60 * 1000); // Warning 15 minutes before expiry
}

// Test Gmail connection using existing Gmail service
export async function testGmailConnection(): Promise<{ connected: boolean; error?: string; userEmail?: string }> {
  try {
    // Import the existing testGmailConnection from gmail service
    const { testGmailConnection: testExistingConnection } = await import('./gmail');
    const result = await testExistingConnection();
    
    return {
      connected: result.connected,
      error: result.error,
      userEmail: result.userEmail
    };
  } catch (error) {
    console.error('Gmail connection test failed:', error);
    return { 
      connected: false, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    };
  }
}

// Test Drive connection using existing Drive service  
export async function testDriveConnectionInternal(): Promise<{ connected: boolean; error?: string; userEmail?: string }> {
  try {
    // Import the existing testDriveConnection from google-drive service
    const { testDriveConnection: testExistingConnection } = await import('./google-drive');
    const result = await testExistingConnection();
    
    return {
      connected: result.connected,
      error: result.error,
      userEmail: result.userEmail
    };
  } catch (error) {
    console.error('Drive connection test failed:', error);
    return { 
      connected: false, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    };
  }
}

// Refresh Gmail token
export async function refreshGmailToken(): Promise<{ success: boolean; error?: string }> {
  try {
    const stored = getStoredCredentials('gmail');
    if (!stored || !stored.refreshToken) {
      throw new Error('No refresh token available');
    }

    gmailOAuth2Client.setCredentials({
      refresh_token: stored.refreshToken,
    });

    const { credentials: newTokens } = await gmailOAuth2Client.refreshAccessToken();
    
    // Update stored credentials
    const updated = {
      ...stored,
      accessToken: newTokens.access_token!,
      expiry: newTokens.expiry_date!,
      lastRefresh: new Date(),
    };
    
    credentials.set('gmail', updated);
    
    console.log('Gmail token refreshed successfully');
    return { success: true };
  } catch (error) {
    console.error('Gmail token refresh failed:', error);
    return { 
      success: false, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    };
  }
}

// Refresh Drive token
export async function refreshDriveToken(): Promise<{ success: boolean; error?: string }> {
  try {
    const stored = getStoredCredentials('drive');
    if (!stored || !stored.refreshToken) {
      throw new Error('No refresh token available');
    }

    driveOAuth2Client.setCredentials({
      refresh_token: stored.refreshToken,
    });

    const { credentials: newTokens } = await driveOAuth2Client.refreshAccessToken();
    
    // Update stored credentials
    const updated = {
      ...stored,
      accessToken: newTokens.access_token!,
      expiry: newTokens.expiry_date!,
      lastRefresh: new Date(),
    };
    
    credentials.set('drive', updated);
    
    console.log('Drive token refreshed successfully');
    return { success: true };
  } catch (error) {
    console.error('Drive token refresh failed:', error);
    return { 
      success: false, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    };
  }
}

// Get health status for a specific service
async function getServiceHealth(service: 'gmail' | 'drive'): Promise<TokenHealth> {
  try {
    // Test connection directly with the service modules
    const connectionTest = service === 'gmail' 
      ? await testGmailConnection()
      : await testDriveConnectionInternal();

    // Check if we have any stored credentials
    const stored = getStoredCredentials(service);
    
    if (!connectionTest.connected) {
      return {
        service,
        isConnected: false,
        hasValidTokens: false,
        refreshTokenValid: false,
        errorMessage: connectionTest.error || 'No stored credentials found',
      };
    }

    // If connection works, we have valid credentials
    return {
      service,
      isConnected: true,
      hasValidTokens: true,
      refreshTokenValid: true,
      userEmail: connectionTest.userEmail,
      connectionDate: stored?.connectedAt?.toISOString(),
      lastRefresh: stored?.lastRefresh?.toISOString(),
      accessTokenExpiry: stored?.expiry ? new Date(stored.expiry).toISOString() : undefined,
      permissions: stored?.scope,
    };
  } catch (error) {
    console.error(`Error checking ${service} health:`, error);
    return {
      service,
      isConnected: false,
      hasValidTokens: false,
      refreshTokenValid: false,
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

// Get overall OAuth health status
export async function getOAuthHealth(): Promise<TokenStatus> {
  console.log('Checking OAuth health status...');
  
  const [gmailHealth, driveHealth] = await Promise.all([
    getServiceHealth('gmail'),
    getServiceHealth('drive'),
  ]);

  // Determine overall health
  let overallHealth: 'healthy' | 'warning' | 'critical' = 'healthy';
  
  const criticalIssues = [
    !gmailHealth.isConnected && !driveHealth.isConnected,
    gmailHealth.errorMessage?.includes('refresh_token') || driveHealth.errorMessage?.includes('refresh_token'),
  ].some(Boolean);

  const warningIssues = [
    !gmailHealth.hasValidTokens || !driveHealth.hasValidTokens,
    gmailHealth.accessTokenExpiry && isTokenExpiringSoon(new Date(gmailHealth.accessTokenExpiry).getTime()),
    driveHealth.accessTokenExpiry && isTokenExpiringSoon(new Date(driveHealth.accessTokenExpiry).getTime()),
  ].some(Boolean);

  if (criticalIssues) {
    overallHealth = 'critical';
  } else if (warningIssues) {
    overallHealth = 'warning';
  }

  return {
    gmail: gmailHealth,
    drive: driveHealth,
    overallHealth,
  };
}

// Auto-refresh tokens that are expiring soon
export async function autoRefreshExpiredTokens(): Promise<void> {
  console.log('Checking for tokens that need auto-refresh...');
  
  const [gmailStored, driveStored] = [
    getStoredCredentials('gmail'),
    getStoredCredentials('drive'),
  ];

  const refreshPromises: Promise<any>[] = [];

  // Check Gmail token
  if (gmailStored && isTokenExpiringSoon(gmailStored.expiry)) {
    console.log('Gmail token expiring soon, auto-refreshing...');
    refreshPromises.push(refreshGmailToken());
  }

  // Check Drive token
  if (driveStored && isTokenExpiringSoon(driveStored.expiry)) {
    console.log('Drive token expiring soon, auto-refreshing...');
    refreshPromises.push(refreshDriveToken());
  }

  if (refreshPromises.length > 0) {
    await Promise.all(refreshPromises);
    console.log('Auto-refresh completed');
  }
}

// Start periodic health monitoring
export function startHealthMonitoring(): void {
  // Check and auto-refresh tokens every 5 minutes
  setInterval(autoRefreshExpiredTokens, 5 * 60 * 1000);
  
  console.log('OAuth health monitoring started');
}

// Initialize health monitoring on service start
startHealthMonitoring();
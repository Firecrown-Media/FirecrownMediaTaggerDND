import { Alert, AlertDescription } from '@/components/ui/alert';
import { Info } from 'lucide-react';

export default function OAuthStatusExplanation() {
  return (
    <Alert className="mb-6 border-blue-200 bg-blue-50">
      <Info className="h-4 w-4 text-blue-600" />
      <AlertDescription className="text-blue-800">
        <strong>OAuth Health Status:</strong> Your OAuth services show as "Disconnected" because no credentials are currently stored in the monitoring system. 
        When you authenticate with Google Drive or Gmail through the main application, your credentials will automatically appear here with real-time monitoring.
        The "Test" buttons can still work because individual services may have cached authentication.
      </AlertDescription>
    </Alert>
  );
}
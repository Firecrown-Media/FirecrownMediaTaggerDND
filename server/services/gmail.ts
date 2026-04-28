import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';

const oauth2Client = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  `${process.env.REPLIT_DEV_DOMAIN}/auth/google/callback`
);

export interface EmailAttachment {
  filename: string;
  mimeType: string;
  data: Buffer;
  size: number;
}

export interface EmailPhotoSubmission {
  messageId: string;
  from: string;
  subject: string;
  date: Date;
  attachments: EmailAttachment[];
}

export async function initializeGmailAuth(accessToken: string, refreshToken: string) {
  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
}

export async function getGmailAuthUrl(): Promise<string> {
  const scopes = ['https://www.googleapis.com/auth/gmail.readonly'];
  
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: scopes,
  });
}

export async function exchangeCodeForTokens(code: string): Promise<{ accessToken: string; refreshToken: string }> {
  const { tokens } = await oauth2Client.getAccessToken(code);
  
  return {
    accessToken: tokens.access_token!,
    refreshToken: tokens.refresh_token!,
  };
}

export async function getPhotoSubmissionsFromGmail(
  accessToken: string,
  refreshToken: string,
  query: string = 'has:attachment (jpg OR jpeg OR png OR tiff OR raw)'
): Promise<EmailPhotoSubmission[]> {
  try {
    oauth2Client.setCredentials({
      access_token: accessToken,
      refresh_token: refreshToken,
    });

    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
    
    // Search for messages with photo attachments
    const messagesResponse = await gmail.users.messages.list({
      userId: 'me',
      q: query,
      maxResults: 50,
    });

    const messages = messagesResponse.data.messages || [];
    const submissions: EmailPhotoSubmission[] = [];

    for (const message of messages) {
      try {
        const messageDetail = await gmail.users.messages.get({
          userId: 'me',
          id: message.id!,
        });

        const headers = messageDetail.data.payload?.headers || [];
        const from = headers.find(h => h.name === 'From')?.value || '';
        const subject = headers.find(h => h.name === 'Subject')?.value || '';
        const dateStr = headers.find(h => h.name === 'Date')?.value || '';
        const date = new Date(dateStr);

        const attachments = await extractAttachmentsFromMessage(gmail, message.id!, messageDetail.data);
        
        if (attachments.length > 0) {
          submissions.push({
            messageId: message.id!,
            from,
            subject,
            date,
            attachments,
          });
        }
      } catch (error) {
        console.error(`Error processing message ${message.id}:`, error);
      }
    }

    return submissions;
  } catch (error) {
    console.error('Gmail API error:', error);
    throw new Error('Failed to fetch photo submissions from Gmail: ' + (error as Error).message);
  }
}

async function extractAttachmentsFromMessage(gmail: any, messageId: string, messageData: any): Promise<EmailAttachment[]> {
  const attachments: EmailAttachment[] = [];
  
  const processParts = async (parts: any[]) => {
    for (const part of parts) {
      if (part.parts) {
        await processParts(part.parts);
      } else if (part.body?.attachmentId) {
        const filename = part.filename || 'unknown';
        const mimeType = part.mimeType || 'application/octet-stream';
        
        // Check if it's an image file
        if (mimeType.startsWith('image/') || 
            filename.match(/\.(jpg|jpeg|png|tiff|raw)$/i)) {
          
          try {
            const attachmentResponse = await gmail.users.messages.attachments.get({
              userId: 'me',
              messageId: messageId,
              id: part.body.attachmentId,
            });

            const data = Buffer.from(attachmentResponse.data.data, 'base64');
            
            attachments.push({
              filename,
              mimeType,
              data,
              size: data.length,
            });
          } catch (error) {
            console.error(`Error downloading attachment ${filename}:`, error);
          }
        }
      }
    }
  };

  if (messageData.payload?.parts) {
    await processParts(messageData.payload.parts);
  }

  return attachments;
}

export async function testGmailConnection(accessToken?: string, refreshToken?: string): Promise<{ connected: boolean; error?: string; userEmail?: string }> {
  try {
    // Use provided tokens or try to get from stored credentials
    if (accessToken && refreshToken) {
      oauth2Client.setCredentials({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
    }

    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
    const profile = await gmail.users.getProfile({ userId: 'me' });
    
    return {
      connected: true,
      userEmail: profile.data.emailAddress || undefined
    };
  } catch (error) {
    console.error('Gmail connection test failed:', error);
    return {
      connected: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

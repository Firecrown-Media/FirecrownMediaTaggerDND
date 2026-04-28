import { simpleParser, ParsedMail, Attachment } from 'mailparser';
import TurndownService from 'turndown';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { insertPhotoSchema } from '@shared/schema';

export interface EmlAttachment {
  filename: string;
  mimeType: string;
  data: Buffer;
  size: number;
  contentId?: string;
}

export interface EmlParseResult {
  headers: {
    from: string;
    to: string;
    cc?: string;
    bcc?: string;
    replyTo?: string;
    subject: string;
    date: Date;
    messageId?: string;
    inReplyTo?: string;
    references?: string;
  };
  contentMarkdown: string;
  attachments: EmlAttachment[];
}

// Configure Turndown for clean markdown conversion
const turndownService = new TurndownService({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '*',
  strongDelimiter: '**',
  linkStyle: 'inlined',
  linkReferenceStyle: 'full'
});

// Add rules for better email formatting
turndownService.addRule('preserveLineBreaks', {
  filter: ['br'],
  replacement: () => '\n'
});

turndownService.addRule('preserveBlockquotes', {
  filter: 'blockquote',
  replacement: (content) => {
    return content.split('\n').map(line => `> ${line}`).join('\n') + '\n\n';
  }
});

// Remove embedded images to prevent massive base64 strings in markdown
turndownService.addRule('removeEmbeddedImages', {
  filter: 'img',
  replacement: (content, node) => {
    const img = node as HTMLImageElement;
    const src = img.getAttribute('src') || '';
    
    // If it's a data URL (base64 embedded image), replace with placeholder
    if (src.startsWith('data:')) {
      const alt = img.getAttribute('alt') || 'embedded image';
      return `[${alt}]`;
    }
    
    // For external images, keep a simple reference
    if (src.startsWith('http')) {
      const alt = img.getAttribute('alt') || 'image';
      return `[${alt}: ${src}]`;
    }
    
    // For content-id references (cid:), replace with placeholder
    if (src.startsWith('cid:')) {
      const alt = img.getAttribute('alt') || 'attached image';
      return `[${alt}]`;
    }
    
    return '[image]';
  }
});

// Helper function to safely extract and format email addresses
function formatEmailAddresses(addresses: any): string {
  if (!addresses) return '';
  
  // Debug logging
  console.log('formatEmailAddresses input:', typeof addresses, addresses);
  
  if (Array.isArray(addresses)) {
    return addresses.map(addr => {
      if (typeof addr === 'string') return addr;
      if (addr && typeof addr === 'object') {
        if (addr.address) {
          return addr.name ? `${addr.name} <${addr.address}>` : addr.address;
        }
        if (addr.value && Array.isArray(addr.value)) {
          return addr.value.map((v: any) => 
            v.name ? `${v.name} <${v.address}>` : v.address
          ).join(', ');
        }
      }
      return String(addr);
    }).join(', ');
  }
  
  if (typeof addresses === 'string') return addresses;
  
  if (addresses && typeof addresses === 'object') {
    if (addresses.address) {
      return addresses.name ? `${addresses.name} <${addresses.address}>` : addresses.address;
    }
    if (addresses.value && Array.isArray(addresses.value)) {
      return addresses.value.map((v: any) => 
        v.name ? `${v.name} <${v.address}>` : v.address
      ).join(', ');
    }
  }
  
  return String(addresses);
}

// Helper function to parse email content from EXIF captions
export function parseEmailFromCaption(caption: string): EmlParseResult | null {
  if (!caption || typeof caption !== 'string') return null;
  
  // Look for email-like patterns in the caption
  const emailPattern = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
  const emails = caption.match(emailPattern);
  
  // Look for common email headers in the caption
  const fromMatch = caption.match(/(?:from|sender):\s*([^<\r\n]+(?:<[^>]+>)?)/i);
  const toMatch = caption.match(/(?:to|recipient):\s*([^<\r\n]+(?:<[^>]+>)?)/i);
  const subjectMatch = caption.match(/(?:subject|re):\s*([^\r\n]+)/i);
  const dateMatch = caption.match(/(?:date|sent):\s*([^\r\n]+)/i);
  
  if (!emails && !fromMatch && !subjectMatch) {
    // Not enough email-like content
    return null;
  }
  
  // Try to parse a date if found
  let parsedDate = new Date();
  if (dateMatch) {
    const attemptedDate = new Date(dateMatch[1].trim());
    if (!isNaN(attemptedDate.getTime())) {
      parsedDate = attemptedDate;
    }
  }
  
  // Extract the main email addresses
  const fromEmail = fromMatch?.[1]?.trim() || emails?.[0] || '';
  const toEmail = toMatch?.[1]?.trim() || emails?.[1] || '';
  
  // Convert the entire caption to markdown (treat as email content)
  const contentMarkdown = turndownService.turndown(caption.replace(/\n/g, '<br>'));
  
  return {
    headers: {
      from: fromEmail,
      to: toEmail,
      subject: subjectMatch?.[1]?.trim() || 'Caption Email Content',
      date: parsedDate,
    },
    contentMarkdown,
    attachments: []
  };
}

// Helper function to clean and format text content
function cleanTextContent(text: string): string {
  if (!text) return '';
  
  // Remove excessive whitespace but preserve intentional line breaks
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function parseEmlFile(filePath: string): Promise<EmlParseResult> {
  try {
    const emlContent = fs.readFileSync(filePath);
    const parsed: ParsedMail = await simpleParser(emlContent);
    
    // Extract email headers
    const headers = {
      from: formatEmailAddresses(parsed.from),
      to: formatEmailAddresses(parsed.to),
      cc: formatEmailAddresses(parsed.cc),
      bcc: formatEmailAddresses(parsed.bcc),
      replyTo: formatEmailAddresses(parsed.replyTo),
      subject: parsed.subject || '',
      date: parsed.date || new Date(),
      messageId: parsed.messageId || undefined,
      inReplyTo: parsed.inReplyTo || undefined,
      references: parsed.references ? (Array.isArray(parsed.references) ? parsed.references.join(', ') : parsed.references.toString()) : undefined
    };
    
    // Convert email content to markdown
    let contentMarkdown = '';
    
    if (parsed.html) {
      // Convert HTML to markdown
      contentMarkdown = turndownService.turndown(parsed.html);
    } else if (parsed.text) {
      // Use plain text and clean it up
      contentMarkdown = cleanTextContent(parsed.text);
    }
    
    // Clean up the markdown content
    contentMarkdown = cleanTextContent(contentMarkdown);
    
    // Extract image attachments
    const attachments: EmlAttachment[] = [];
    
    if (parsed.attachments) {
      for (const attachment of parsed.attachments) {
        // Only process image attachments
        if (attachment.contentType && attachment.contentType.startsWith('image/')) {
          attachments.push({
            filename: attachment.filename || `attachment_${Date.now()}.jpg`,
            mimeType: attachment.contentType,
            data: attachment.content,
            size: attachment.size || attachment.content.length,
            contentId: attachment.contentId
          });
        }
      }
    }
    
    return {
      headers,
      contentMarkdown,
      attachments
    };
    
  } catch (error) {
    console.error('Error parsing EML file:', error);
    throw new Error(`Failed to parse EML file: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

// Helper function to save attachment as photo file
export async function saveAttachmentAsPhoto(
  attachment: EmlAttachment,
  uploadDir: string = 'uploads'
): Promise<string> {
  // Generate unique filename
  const timestamp = Date.now();
  const randomString = crypto.randomBytes(6).toString('hex');
  const ext = path.extname(attachment.filename) || '.jpg';
  const filename = `eml_${timestamp}_${randomString}${ext}`;
  const filePath = path.join(uploadDir, filename);
  
  // Ensure upload directory exists
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  
  // Write attachment data to file
  fs.writeFileSync(filePath, attachment.data);
  
  return filePath;
}

// Create photo records from EML parse result
export function createPhotoDataFromEml(
  eml: EmlParseResult,
  attachment: EmlAttachment,
  filePath: string,
  groupId?: number
) {
  const photoData = {
    filename: path.basename(filePath),
    originalName: attachment.filename,
    size: attachment.size,
    format: attachment.mimeType.split('/')[1].toUpperCase(),
    width: 0, // Will be set by image processing
    height: 0, // Will be set by image processing
    filePath: filePath,
    thumbnailPath: null,
    
    // Group assignment
    groupId: groupId || null,
    
    // Source information
    source: 'eml_import' as const,
    emailFrom: eml.headers.from,
    emailSubject: eml.headers.subject,
    emailDate: eml.headers.date,
    
    // EML-specific headers
    emailTo: eml.headers.to,
    emailCc: eml.headers.cc || null,
    emailBcc: eml.headers.bcc || null,
    emailReplyTo: eml.headers.replyTo || null,
    emailMessageId: eml.headers.messageId || null,
    emailInReplyTo: eml.headers.inReplyTo || null,
    emailReferences: eml.headers.references || null,
    emailContentMarkdown: eml.contentMarkdown,
    
    // AI processing
    aiProcessingStatus: 'pending' as const,
    aiTags: [],
    confidence: null,
    
    // Status
    status: 'needs_review' as const,
    favored: false
  };
  
  return photoData;
}
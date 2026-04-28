import { GoogleGenAI } from "@google/genai";
import { storage } from "../storage.js";

// Initialize Gemini API client (uses GEMINI_API_KEY_BACKUP as primary)
const primaryKey = process.env.GEMINI_API_KEY_BACKUP || "";

const primaryAI = primaryKey ? new GoogleGenAI({ apiKey: primaryKey }) : null;

// Log configuration status
console.log(`🔑 Gemini API Configuration:`);
console.log(`  - Gemini key: ${primaryKey ? '✅ Configured' : '❌ Missing'}`);
console.log(`  - Fallback: OpenAI GPT-4o Vision`);
if (primaryKey) {
  console.log(`  - Daily quota: ~250 images (free tier)`);
}

// Simple fuzzy matching function for credit author names
function calculateSimilarity(str1: string, str2: string): number {
  // Normalize strings for comparison
  const normalize = (str: string) => str.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  const a = normalize(str1);
  const b = normalize(str2);
  
  if (a === b) return 1.0;
  
  // Check if one is a substring of the other (for middle initial variations)
  if (a.includes(b) || b.includes(a)) return 0.8;
  
  // Simple Levenshtein distance calculation
  const matrix = Array(b.length + 1).fill(null).map(() => Array(a.length + 1).fill(null));
  
  for (let i = 0; i <= a.length; i++) matrix[0][i] = i;
  for (let j = 0; j <= b.length; j++) matrix[j][0] = j;
  
  for (let j = 1; j <= b.length; j++) {
    for (let i = 1; i <= a.length; i++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[j][i] = Math.min(
        matrix[j - 1][i] + 1,     // deletion
        matrix[j][i - 1] + 1,     // insertion
        matrix[j - 1][i - 1] + cost // substitution
      );
    }
  }
  
  const maxLength = Math.max(a.length, b.length);
  return maxLength === 0 ? 1.0 : (maxLength - matrix[b.length][a.length]) / maxLength;
}

// Find similar credit authors in the database
async function findSimilarCreditAuthors(suggestedName: string): Promise<string[]> {
  try {
    const existingAuthors = await storage.getCreditAuthors();
    const similarities = existingAuthors.map(author => ({
      name: author.name,
      similarity: calculateSimilarity(suggestedName, author.name)
    }));
    
    // Return authors with similarity > 0.7, sorted by similarity
    return similarities
      .filter(item => item.similarity > 0.7)
      .sort((a, b) => b.similarity - a.similarity)
      .map(item => item.name);
  } catch (error) {
    console.error('Error finding similar credit authors:', error);
    return [];
  }
}

export interface AITagResult {
  tags: string[];
  confidence: number;
  category: string;
  creditLine?: string;
  suggestedCreditAuthors?: string[];
}

// List of proper nouns that should remain capitalized
const PROPER_NOUNS = [
  'Earth', 'Moon', 'Sun', 'Mars', 'Venus', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto',
  'Milky Way', 'Andromeda', 'Orion', 'Cassiopeia', 'Ursa Major', 'Ursa Minor', 'Cygnus',
  'Centaurus', 'Pegasus', 'Polaris', 'Sirius', 'Vega', 'Betelgeuse', 'Rigel', 'Altair',
  'Octans', 'Draco', 'Leo', 'Virgo', 'Scorpius', 'Sagittarius', 'Aquarius', 'Gemini',
  'Cancer', 'Taurus', 'Aries', 'Pisces', 'Capricornus', 'Libra', 'Ophiuchus', 'Serpens',
  'Boötes', 'Auriga', 'Perseus', 'Andromeda', 'Triangulum', 'Aries', 'Aquila', 'Delphinus',
  'Sagitta', 'Vulpecula', 'Lyra', 'Hercules', 'Corona Borealis', 'Boötes', 'Coma Berenices',
  'Messier', 'NGC', 'IC', 'Hubble', 'Kepler', 'Galileo', 'Newton', 'Einstein',
  'Boeing', 'Airbus', 'Cessna', 'Piper', 'Beechcraft', 'Cirrus', 'Embraer', 'Bombardier',
  'NASA', 'ESA', 'SpaceX', 'Blue Origin', 'Virgin Galactic', 'FAA', 'NOAA', 'USGS',
  'Atlantic', 'Pacific', 'Indian', 'Arctic', 'Antarctic', 'Mediterranean', 'Caribbean',
  'Honda', 'Yamaha', 'Kawasaki', 'Suzuki', 'Harley-Davidson', 'BMW', 'Ducati',
  'Atlas', 'Maia', 'Merope', 'Pleione', 'Pleiades', 'Hyades', 'Aldebaran',
  'America', 'Europe', 'Asia', 'Africa', 'Australia', 'Antarctica', 'North America', 'South America',
  'United States', 'Canada', 'Mexico', 'Britain', 'France', 'Germany', 'Italy', 'Spain',
  'Great Northern Railway', 'Union Pacific', 'BNSF', 'Norfolk Southern', 'CSX', 'Amtrak',
  'F-unit', 'EMD', 'GE', 'Alco', 'Baldwin', 'Lima', 'Fairbanks-Morse',
  'PlaneWave', 'Celestron', 'Meade', 'Takahashi', 'Sky-Watcher', 'Orion', 'Explore Scientific',
  'Astro-Physics', 'Paramount', 'Bisque', 'Software Bisque', 'ZWO', 'QSI', 'SBIG', 'Moravian',
  'CDK', 'EdgeHD', 'RC', 'Ritchey-Chrétien', 'Schmidt-Cassegrain', 'Newtonian', 'Refractor',
  'PixInsight', 'MaxIm DL', 'TheSkyX', 'NINA', 'Sequence Generator Pro', 'SGP'
];

// Function to normalize tags to lowercase unless they're proper nouns
function normalizeTag(tag: string): string {
  // First, clean the tag
  let cleanTag = tag.trim();
  
  // Start with lowercase version
  let normalizedTag = cleanTag.toLowerCase();
  
  // Common words that should ALWAYS be lowercase (Gemini often capitalizes these incorrectly)
  const FORCE_LOWERCASE = [
    'aircraft', 'airplane', 'helicopter', 'jet', 'commercial', 'private', 'military',
    'cockpit', 'engine', 'wing', 'propeller', 'landing', 'takeoff', 'pilot', 'aviation',
    'telescope', 'observatory', 'astrograph', 'refractor', 'reflector', 'mount', 'camera',
    'boat', 'ship', 'yacht', 'sailboat', 'sailing', 'ocean', 'water', 'harbor', 'navigation',
    'professional', 'modern', 'vintage', 'equipment', 'technology', 'instrument', 'control',
    'cloud', 'storm', 'weather', 'sunrise', 'sunset', 'moonlight', 'starlight',
    'landscape', 'seascape', 'cityscape', 'horizon', 'reflection', 'silhouette', 'shadow',
    'action', 'motion', 'static', 'dynamic', 'close-up', 'wide-angle', 'telephoto', 'macro',
    'emission', 'reflection', 'planetary', 'dark', 'absorption', 'supernova', 'remnant',
    'open', 'globular', 'cluster', 'spiral', 'elliptical', 'lenticular', 'irregular', 'dwarf',
    'broadband', 'narrowband', 'filter', 'luminance', 'hydrogen', 'oxygen', 'sulfur',
    'nebula', 'galaxy', 'star', 'constellation', 'object', 'celestial', 'astronomical'
  ];
  
  // Force these words to lowercase if they appear anywhere in the tag
  for (const word of FORCE_LOWERCASE) {
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    normalizedTag = normalizedTag.replace(regex, word.toLowerCase());
  }
  
  // Additional forced lowercase for multi-word phrases that are commonly capitalized incorrectly
  const FORCE_LOWERCASE_PHRASES = [
    'commercial aviation', 'private aircraft', 'military aircraft', 'flight deck', 'control tower',
    'sailing yacht', 'motor yacht', 'speed boat', 'fishing boat', 'cargo ship', 'cruise ship',
    'emission nebula', 'reflection nebula', 'planetary nebula', 'dark nebula', 'absorption nebula',
    'spiral galaxy', 'elliptical galaxy', 'lenticular galaxy', 'irregular galaxy', 'dwarf galaxy',
    'open cluster', 'globular cluster', 'star cluster', 'star formation', 'supernova remnant',
    'narrowband imaging', 'broadband imaging', 'hydrogen alpha', 'doubly ionized oxygen'
  ];
  
  for (const phrase of FORCE_LOWERCASE_PHRASES) {
    const regex = new RegExp(`\\b${phrase.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    normalizedTag = normalizedTag.replace(regex, phrase.toLowerCase());
  }
  
  // Check for specific catalog designations first (NGC, IC, M followed by numbers)
  if (/^(ngc|ic|m)\s?\d+/i.test(normalizedTag)) {
    return normalizedTag.replace(/^(ngc|ic|m)(\s?)(\d+)/i, (match, prefix, space, number) => {
      return prefix.toUpperCase() + space + number;
    });
  }
  
  // Check for Roman numerals and keep them uppercase
  normalizedTag = normalizedTag.replace(/\b[ivx]+\b/g, (match) => {
    // Only convert if it's actually a Roman numeral pattern
    if (/^[ivx]+$/i.test(match) && match.length <= 4) {
      return match.toUpperCase();
    }
    return match;
  });
  
  // Special handling: Remove "constellation" prefix/suffix from constellation names
  // E.g., "constellation Aries" -> "Aries", "Aries constellation" -> "Aries"
  const constellationNames = [
    'Andromeda', 'Antlia', 'Apus', 'Aquarius', 'Aquila', 'Ara', 'Aries', 'Auriga',
    'Boötes', 'Caelum', 'Camelopardalis', 'Cancer', 'Canes Venatici', 'Canis Major', 
    'Canis Minor', 'Capricornus', 'Carina', 'Cassiopeia', 'Centaurus', 'Cepheus', 
    'Cetus', 'Chamaeleon', 'Circinus', 'Columba', 'Coma Berenices', 'Corona Australis',
    'Corona Borealis', 'Corvus', 'Crater', 'Crux', 'Cygnus', 'Delphinus', 'Dorado',
    'Draco', 'Equuleus', 'Eridanus', 'Fornax', 'Gemini', 'Grus', 'Hercules',
    'Horologium', 'Hydra', 'Hydrus', 'Indus', 'Lacerta', 'Leo', 'Leo Minor',
    'Lepus', 'Libra', 'Lupus', 'Lynx', 'Lyra', 'Mensa', 'Microscopium',
    'Monoceros', 'Musca', 'Norma', 'Octans', 'Ophiuchus', 'Orion', 'Pavo',
    'Pegasus', 'Perseus', 'Phoenix', 'Pictor', 'Pisces', 'Piscis Austrinus',
    'Puppis', 'Pyxis', 'Reticulum', 'Sagitta', 'Sagittarius', 'Scorpius',
    'Sculptor', 'Scutum', 'Serpens', 'Sextans', 'Taurus', 'Telescopium',
    'Triangulum', 'Triangulum Australe', 'Tucana', 'Ursa Major', 'Ursa Minor',
    'Vela', 'Virgo', 'Volans', 'Vulpecula'
  ];
  
  // Check if tag contains a constellation name with "constellation" word
  for (const constellation of constellationNames) {
    // Remove "constellation" prefix: "constellation Aries" -> "Aries"
    const prefixRegex = new RegExp(`\\bconstellation\\s+${constellation.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}\\b`, 'gi');
    if (prefixRegex.test(normalizedTag)) {
      normalizedTag = normalizedTag.replace(prefixRegex, constellation);
      break;
    }
    
    // Remove "constellation" suffix: "Aries constellation" -> "Aries" 
    const suffixRegex = new RegExp(`\\b${constellation.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}\\s+constellation\\b`, 'gi');
    if (suffixRegex.test(normalizedTag)) {
      normalizedTag = normalizedTag.replace(suffixRegex, constellation);
      break;
    }
  }

  // Check for proper nouns and restore their capitalization
  for (const properNoun of PROPER_NOUNS) {
    const regex = new RegExp(`\\b${properNoun.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}\\b`, 'gi');
    normalizedTag = normalizedTag.replace(regex, properNoun);
  }
  
  return normalizedTag;
}

export async function analyzePhotoForTags(base64Image: string, filename: string, emailContext?: string): Promise<AITagResult> {
  try {
    // Validate base64 image
    if (!base64Image || base64Image.length < 100) {
      throw new Error("Invalid or empty image data");
    }

    // Determine MIME type from filename
    const extension = filename.toLowerCase().split('.').pop();
    let mimeType = "image/jpeg";
    if (extension === "png") mimeType = "image/png";
    if (extension === "webp") mimeType = "image/webp";

    const systemPrompt = `You are an expert photo analyst for magazine editors specializing in aviation, boating, and astronomy content. 

Analyze images and provide relevant tags AND generate a credit line in JSON format with these fields:
- tags: array of specific, relevant tags (5-10 tags maximum)
- confidence: overall confidence score (0-100)
- category: primary category (aviation, boating, astronomy, or general)
- creditLine: suggested photo credit line based on image analysis and email context

Focus on:
- Aviation: aircraft types, cockpit elements, flight operations, pilot equipment, airports, avionics
- Boating: vessel types, marine equipment, water conditions, sailing, navigation, harbors
- Astronomy: telescopes, celestial objects, observatories, equipment, mounts, cameras
- General: workspace, technology, editorial environments, equipment

ASTRONOMY TAGGING REQUIREMENTS:
- Use COMPLETE SCIENTIFIC CLASSIFICATIONS with proper terminology:
  
  CLUSTERS: "open cluster", "globular cluster" (never just "cluster")
  GALAXIES: "spiral galaxy", "elliptical galaxy", "lenticular galaxy", "irregular galaxy", "dwarf galaxy"
  NEBULAE: "emission nebula", "reflection nebula", "dark nebula", "planetary nebula", "supernova remnant"
  
- AVOID generic terms: "stars", "outer space", "night sky", "space", "nebula", "galaxy", "cluster"
- ALWAYS include the CONSTELLATION name (proper noun, capitalized): "Orion", "Cassiopeia", "Octans"
- Tag imaging techniques: "narrowband", "broadband", "LRGB", "Ha", "OIII", "SII", "RGB"
- Include catalog designations: "NGC 1234", "IC 456", "M42", "Messier 31"

EQUIPMENT TAGGING IS CRITICAL:
- ALWAYS tag specific equipment mentioned in emails (telescopes, mounts, cameras, filters)
- Include model names and brands: "PlaneWave CDK 17", "L500 mount", "ZWO camera", "Ha filter"
- Technical specifications are valuable for organization and searchability
- Equipment tags help editors find photos by the gear used

CRITICAL TAGGING RULES:
1. ALL tags must be lowercase EXCEPT proper nouns
2. Proper nouns include: specific celestial objects (Mars, Orion, NGC 1234), companies (Boeing, NASA), places (Atlantic Ocean), people names
3. Scientific terms should be lowercase: "aircraft", "telescope", "emission nebula", "cockpit", "engine", "wing", "navigation", "sailing", "spiral galaxy"
4. Do NOT capitalize general descriptive terms like "Commercial", "Private", "Professional", "Modern", "Night Sky", "Outer Space", etc.

Examples of CORRECT tagging:
- ✓ "commercial aircraft", "Boeing 737", "Mars", "Orion" 
- ✓ "telescope", "NGC 1234", "emission nebula", "spiral galaxy"
- ✓ "sailboat", "Atlantic Ocean", "navigation", "globular cluster"
- ✓ "open cluster", "lenticular galaxy", "Cassiopeia", "Ha filter"
- ✓ "planetary nebula", "elliptical galaxy", "dark nebula", "Octans"
- ✗ "Commercial Aircraft", "Telescope", "stars", "outer space", "night sky"
- ✗ "nebula", "galaxy", "cluster" (always use complete classifications)

CREDIT LINE GENERATION - CRITICAL INSTRUCTIONS:
Generate ONLY the photographer's name(s). NEVER include any other information.

FORBIDDEN - DO NOT INCLUDE:
- "Image by" prefix
- Equipment names (telescope, camera, etc.)
- Location details (city, country, etc.) 
- Technical specifications
- Descriptive phrases like "using a"
- Any text other than the photographer's name

CORRECT EXAMPLES:
- "Nicholas Clarke" ✓
- "John Smith" ✓  
- "NASA/ESA" ✓
- "Smith/Johnson" ✓

WRONG EXAMPLES - NEVER DO THIS:
- "Image by Nicholas Clarke" ✗
- "Nicholas Clarke, Victoria, Australia" ✗
- "Nicholas Clarke using a PlaneWave CDK 17" ✗
- "Courtesy of Nicholas Clarke" ✗

Extract ONLY the photographer's name from email sender or content.

${emailContext ? `

ADDITIONAL CONTEXT FROM EMAIL:
The following email content describes this image or provides context about it:
---
${emailContext}
---

Use this email context to understand:
- Specific equipment or technical details mentioned (CRITICAL FOR TAGGING)
- Location information
- Technical specifications or settings
- Purpose or context of the photo
- Any specific objects or features highlighted by the sender
- Photographer attribution or credit information

Pay special attention to:
- Equipment specifications (telescopes, mounts, cameras, filters) - MUST BE TAGGED
- Names mentioned in the email (photographer, author, sender)
- Technical details like exposure times, filters used, processing methods
- Any existing credit or attribution mentioned

CRITICAL: Extract ALL equipment mentioned in the email for tagging:
- Telescope models: "PlaneWave CDK 17", "Celestron EdgeHD", etc.
- Mount models: "L500 mount", "AP1600", "Paramount", etc. 
- Camera models: "ZWO ASI", "QSI", "SBIG", etc.
- Filters: "Ha filter", "OIII", "LRGB", "broadband", etc.
- Processing software: "PixInsight", "Photoshop", etc.

Incorporate ALL relevant equipment details from the email into your tagging while maintaining the lowercase formatting rules.` : ''}

Provide specific, actionable tags that editors would use for organizing and searching photos, and a credit line containing ONLY the photographer's name - nothing else.

CRITICAL: The creditLine field must contain ONLY the photographer's name. Examples:
- CORRECT: "Nicholas Clarke"
- WRONG: "Image by Nicholas Clarke"
- WRONG: "Nicholas Clarke, Victoria, Australia"
- WRONG: "Nicholas Clarke using a PlaneWave CDK 17"

Respond with JSON in this format: {"tags": ["tag1", "tag2"], "confidence": 85, "category": "aviation", "creditLine": "Nicholas Clarke"}`;

    if (!primaryAI) {
      throw new Error("Gemini API key not configured");
    }
    
    const response = await primaryAI.models.generateContent({
      model: "gemini-2.5-flash",
      config: {
        systemInstruction: systemPrompt,
        responseMimeType: "application/json",
        responseSchema: {
          type: "object",
          properties: {
            tags: { 
              type: "array",
              items: { type: "string" }
            },
            confidence: { type: "number" },
            category: { type: "string" },
            creditLine: { type: "string" },
          },
          required: ["tags", "confidence", "category", "creditLine"],
        },
      },
      contents: [
        {
          inlineData: {
            data: base64Image,
            mimeType: mimeType,
          },
        },
        `Analyze this photo (filename: ${filename}) and generate relevant tags for magazine editorial use.${emailContext ? ' Consider the email context provided in the system prompt for additional details about the image.' : ''}`,
      ],
    });

    const rawJson = response.text;
    
    console.log(`Raw Gemini response for ${filename}:`, rawJson);
    
    if (rawJson) {
      const result = JSON.parse(rawJson);
      
      console.log(`Identified tags before normalization:`, result.tags);
      
      // Process credit line for fuzzy matching
      let suggestedCreditAuthors: string[] = [];
      if (result.creditLine) {
        // Parse individual authors from credit line (split by / or comma)
        const authorNames = result.creditLine.split(/[\/,]/).map((name: string) => name.trim()).filter(Boolean);
        
        // Find similar existing authors for each suggested name
        for (const authorName of authorNames) {
          const similarAuthors = await findSimilarCreditAuthors(authorName);
          if (similarAuthors.length > 0) {
            suggestedCreditAuthors.push(...similarAuthors);
          }
        }
      }
      
      const normalizedTags = (result.tags || []).map((tag: string) => normalizeTag(tag));
      console.log(`Final normalized tags:`, normalizedTags);
      
      return {
        tags: normalizedTags,
        confidence: Math.max(0, Math.min(100, result.confidence || 0)),
        category: result.category || "general",
        creditLine: result.creditLine || undefined,
        suggestedCreditAuthors: suggestedCreditAuthors.length > 0 ? suggestedCreditAuthors : undefined
      };
    } else {
      throw new Error("Empty response from Gemini model");
    }
  } catch (error: any) {
    console.error("Gemini analysis failed:", error);
    
    // Check for quota exhaustion specifically
    if (error.status === 429 || (error.message && error.message.includes('quota'))) {
      throw new Error("AI_QUOTA_EXCEEDED");
    }
    
    // Check for other rate limit errors
    if (error.status >= 400 && error.status < 500) {
      throw new Error("AI_REQUEST_ERROR: " + (error.message || 'Request failed'));
    }
    
    throw new Error("AI_PROCESSING_ERROR: " + (error.message || 'Unknown error'));
  }
}

export async function extractCreditLineFromEmail(emailContent: string, emailFrom?: string): Promise<string | null> {
  try {
    const prompt = `Extract ONLY the photographer's name from this email. Return just the name, nothing else.

Email from: ${emailFrom || 'Unknown'}

Email content:
${emailContent}

Rules:
1. Return ONLY the photographer's name
2. If multiple photographers, separate with "/" 
3. Do NOT include "Image by", location, equipment, or any other text
4. If no clear photographer name, return the sender's name
5. Examples of correct responses: "Nicholas Clarke", "John Smith/Jane Doe", "NASA"

Photographer name:`;

    if (!primaryAI) {
      throw new Error("Gemini API key not configured");
    }
    
    const response = await primaryAI.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [prompt],
    });

    const result = response.text?.trim();
    
    // Clean up any remaining unwanted prefixes
    if (result) {
      const cleaned = result
        .replace(/^(Image by|Photo by|Credit:|Courtesy of)\s*/i, '')
        .replace(/,.*$/, '') // Remove everything after first comma
        .replace(/\s+using.*$/, '') // Remove "using equipment" parts
        .replace(/\s+from.*$/, '') // Remove "from location" parts
        .trim();
      
      return cleaned || null;
    }
    
    return null;
  } catch (error) {
    console.error("Failed to extract credit line from email:", error);
    return null;
  }
}

export async function generatePhotoDescription(base64Image: string): Promise<string> {
  try {
    if (!primaryAI) {
      throw new Error("Gemini API key not configured");
    }
    
    const response = await primaryAI.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          inlineData: {
            data: base64Image,
            mimeType: "image/jpeg",
          },
        },
        "Provide a detailed, professional description of this photo suitable for magazine editorial use. Focus on key visual elements, context, and notable aspects.",
      ],
    });

    return response.text || "";
  } catch (error) {
    console.error("Gemini description generation failed:", error);
    throw new Error("Failed to generate photo description: " + (error as Error).message);
  }
}
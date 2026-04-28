import type { CreditAuthor } from "@shared/schema";

interface CreditAuthorsProps {
  creditAuthors?: CreditAuthor[];
  creditLine?: string;
  onAuthorClick?: (authorName: string) => void;
  className?: string;
}

export default function CreditAuthors({ creditAuthors, creditLine, onAuthorClick, className = "" }: CreditAuthorsProps) {
  // If we have creditAuthors from the database, use those
  if (creditAuthors && creditAuthors.length > 0) {
    return (
      <span className={className}>
        {creditAuthors.map((author, index) => (
          <span key={author.id}>
            <button
              onClick={() => onAuthorClick?.(author.name)}
              className="text-fc-blue hover:text-blue-700 hover:underline transition-colors cursor-pointer inline"
              title={`Search for photos by ${author.name}`}
            >
              {author.name}
            </button>
            {index < creditAuthors.length - 1 && <span className="text-fc-muted">/</span>}
          </span>
        ))}
      </span>
    );
  }

  // Fallback to parsing creditLine string if no creditAuthors are available
  if (creditLine && creditLine.trim()) {
    const authorNames = creditLine.split('/').map(name => name.trim()).filter(name => name.length > 0);
    
    if (authorNames.length === 0) {
      return <span className={`text-fc-muted ${className}`}>[no credit]</span>;
    }

    return (
      <span className={className}>
        {authorNames.map((authorName, index) => (
          <span key={index}>
            <button
              onClick={() => onAuthorClick?.(authorName)}
              className="text-fc-blue hover:text-blue-700 hover:underline transition-colors cursor-pointer inline"
              title={`Search for photos by ${authorName}`}
            >
              {authorName}
            </button>
            {index < authorNames.length - 1 && <span className="text-fc-muted">/</span>}
          </span>
        ))}
      </span>
    );
  }

  return <span className={`text-fc-muted ${className}`}>[no credit]</span>;
}
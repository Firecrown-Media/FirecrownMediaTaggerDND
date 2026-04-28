import { Input } from "@/components/ui/input";
import { X } from "lucide-react";

interface SearchInputProps {
  onSearchChange: (value: string) => void;
  onSearchKeyDown?: (e: React.KeyboardEvent) => void;
  searchValue: string;
  placeholder?: string;
  className?: string;
}

export default function SearchInput({ onSearchChange, onSearchKeyDown, searchValue, placeholder, className }: SearchInputProps) {
  const handleClear = () => {
    onSearchChange("");
  };

  return (
    <div className="relative">
      <Input
        type="text"
        placeholder={placeholder}
        value={searchValue}
        onChange={(e) => onSearchChange(e.target.value)}
        onKeyDown={onSearchKeyDown}
        className={className}
      />
      {searchValue && (
        <button
          onClick={handleClear}
          className="absolute right-8 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
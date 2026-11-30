interface TagListProps {
  tags: string[];
  onAdd?: () => void;
}

export function TagList({ tags, onAdd }: TagListProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {tags.map((tag) => (
        <span key={tag} className="rounded-full bg-primary-soft px-3 py-1.5 text-sm font-semibold text-primary">
          {tag}
        </span>
      ))}
      <button
        className="rounded-full border-2 border-dashed border-border px-4 py-1.5 text-sm font-semibold text-muted-foreground"
        onClick={onAdd}
        type="button"
      >
        + เพิ่ม
      </button>
    </div>
  );
}

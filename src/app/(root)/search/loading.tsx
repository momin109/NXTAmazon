export default function SearchLoading() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-12 rounded bg-muted" />
      <div className="grid grid-cols-1 gap-6 md:grid-cols-5">
        <div className="h-64 rounded bg-muted md:col-span-1" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 md:col-span-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-80 rounded bg-muted" />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The offer name with every case-insensitive occurrence of the search text marked, matching
 * the server's substring search. Plain string comparison: no regular expression is built from
 * user input.
 */
export function HighlightedName({ name, query }: { name: string; query: string }) {
  const needle = query.trim().toLowerCase();
  if (!needle) return <>{name}</>;
  const haystack = name.toLowerCase();
  const parts: Array<{ text: string; hit: boolean }> = [];
  let from = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
    if (at > from) parts.push({ text: name.slice(from, at), hit: false });
    parts.push({ text: name.slice(at, at + needle.length), hit: true });
    from = at + needle.length;
  }
  if (from < name.length) parts.push({ text: name.slice(from), hit: false });
  return (
    <>
      {parts.map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded-sm bg-accent-500/25 px-0.5 text-inherit">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

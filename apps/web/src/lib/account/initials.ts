/**
 * Fix prompt 15: avatar initials are the first letters of the first two words of the name
 * ("Quadri Adeyemi Bello" → "QA"), upper-cased. One word gives one letter; no name gives "C".
 */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((p) => Array.from(p)[0] ?? "");
  return (letters.join("") || "C").toUpperCase();
}

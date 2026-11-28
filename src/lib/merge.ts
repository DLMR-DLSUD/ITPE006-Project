/**
 * Three-way merge of JSON data, used when two server instances saved the store at the
 * same time (MongoDB mode). `base` is what this instance loaded, `ours` is what it has now,
 * `theirs` is what the other instance already saved. Changes on both sides are kept:
 *  - objects merge key by key (recursively)
 *  - arrays merge item by item, matched by `id` (or by value for primitives)
 *  - when both sides changed the same scalar, ours wins
 */
type Json = unknown;

const isObj = (v: Json): v is Record<string, Json> => typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: Json, b: Json) => a === b || JSON.stringify(a) === JSON.stringify(b);
const keyOf = (v: Json): string => (isObj(v) && typeof v.id === "string" ? `id:${v.id}` : `v:${JSON.stringify(v)}`);

export function merge3(base: Json, ours: Json, theirs: Json): Json {
  if (same(ours, base)) return theirs; // we changed nothing here
  if (same(theirs, base) || same(ours, theirs)) return ours; // only we changed it
  if (isObj(ours) && isObj(theirs)) {
    const b = isObj(base) ? base : {};
    const out: Record<string, Json> = { ...theirs };
    for (const k of new Set([...Object.keys(ours), ...Object.keys(b)])) {
      if (!(k in ours)) {
        // we deleted it; keep their copy only if they changed it meanwhile
        if (k in out && same(out[k], b[k])) delete out[k];
      } else if (!same(ours[k], b[k])) {
        out[k] = k in theirs ? merge3(b[k], ours[k], theirs[k]) : ours[k];
      }
    }
    return out;
  }
  if (Array.isArray(ours) && Array.isArray(theirs)) {
    const b = new Map((Array.isArray(base) ? base : []).map((v) => [keyOf(v), v]));
    const o = new Map(ours.map((v) => [keyOf(v), v]));
    const out = theirs.slice();
    const at = new Map(out.map((v, i) => [keyOf(v), i]));
    for (const [k, v] of o) {
      if (!b.has(k)) {
        if (!at.has(k)) out.push(v); // we added it
      } else if (!same(v, b.get(k)) && at.has(k)) {
        out[at.get(k)!] = merge3(b.get(k), v, out[at.get(k)!]); // we changed it
      }
    }
    const removed = new Set([...b.keys()].filter((k) => !o.has(k))); // we removed it (or capped it)
    return removed.size ? out.filter((v) => !removed.has(keyOf(v))) : out;
  }
  return ours;
}

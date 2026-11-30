type Doc = Record<string, unknown>;

/**
 * Drop live-only fields from a doc as it is archived (occurrence marked
 * Complete). Live-only data is transient context that makes sense only while an
 * event is in-flight — it should NOT travel into history.
 *
 * Currently: Behemoth's Attack-Defense spawn screenshots (`atkDef.*.screenshot`).
 * The coord/date/time stay (useful for replay); only the screenshot URL drops.
 *
 * Pure: returns a NEW doc (or the same reference when nothing changed).
 */
export function stripLiveOnly(doc: Doc): Doc {
  const atkDef = doc['atkDef'];
  if (!atkDef || typeof atkDef !== 'object') return doc;

  let changed = false;
  const out: Doc = {};
  for (const [phase, raw] of Object.entries(atkDef as Doc)) {
    if (raw && typeof raw === 'object' && 'screenshot' in (raw as Doc)) {
      const { screenshot, ...rest } = raw as Doc;
      void screenshot;
      out[phase] = rest;
      changed = true;
    } else {
      out[phase] = raw;
    }
  }
  if (!changed) return doc;
  return { ...doc, atkDef: out };
}

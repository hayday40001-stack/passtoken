/**
 * Duplicate detection for imports and the vault.
 * Passwords are compared via keyed HMAC fingerprints, so nothing needs decrypting.
 */

export interface ExistingRef {
  id: string;
  loginId: string;
  folderId: string | null;
  passwordHmac: string;
}

export type DupKind =
  | "exact_same_folder" // same ID + same password, already in the target folder
  | "exact_other_folder" // same ID + same password, in another folder
  | "id_conflict" // same ID, different password
  | "in_batch_exact" // repeated inside the paste with the same password
  | "in_batch_id"; // repeated inside the paste with a different password

export type DupAction = "skip" | "keep_existing" | "update_existing" | "keep_both" | "move_existing";

export interface DupInfo {
  kind: DupKind;
  existing: ExistingRef[]; // records already in the vault (empty for in-batch dups)
  firstRowKey?: string; // for in-batch dups: the row this one repeats
}

export interface CandidateRow {
  key: string;
  loginId: string;
  hmac: string;
}

export function detectDuplicates(
  rows: CandidateRow[],
  existing: ExistingRef[],
  targetFolderId: string | null,
): Map<string, DupInfo> {
  const byId = new Map<string, ExistingRef[]>();
  for (const e of existing) {
    const list = byId.get(e.loginId);
    if (list) list.push(e);
    else byId.set(e.loginId, [e]);
  }
  const seen = new Map<string, CandidateRow[]>(); // loginId -> earlier rows in batch
  const out = new Map<string, DupInfo>();

  for (const r of rows) {
    const earlier = seen.get(r.loginId);
    if (earlier) {
      const same = earlier.find((e) => e.hmac === r.hmac);
      out.set(r.key, { kind: same ? "in_batch_exact" : "in_batch_id", existing: [], firstRowKey: (same ?? earlier[0]).key });
      earlier.push(r);
      continue;
    }
    seen.set(r.loginId, [r]);

    const ex = byId.get(r.loginId);
    if (!ex?.length) continue;
    const exact = ex.filter((e) => e.passwordHmac === r.hmac);
    if (exact.length) {
      const inTarget = exact.some((e) => e.folderId === targetFolderId);
      out.set(r.key, { kind: inTarget ? "exact_same_folder" : "exact_other_folder", existing: exact });
    } else {
      out.set(r.key, { kind: "id_conflict", existing: ex });
    }
  }
  return out;
}

/** Safe defaults: never overwrite automatically. */
export function defaultAction(): DupAction {
  return "skip";
}

/** Which actions make sense per duplicate kind (used by the UI). */
export function allowedActions(kind: DupKind): DupAction[] {
  switch (kind) {
    case "exact_same_folder":
      return ["skip", "keep_existing", "keep_both"];
    case "exact_other_folder":
      return ["skip", "keep_existing", "move_existing", "keep_both"];
    case "id_conflict":
      return ["skip", "keep_existing", "update_existing", "move_existing", "keep_both"];
    case "in_batch_exact":
    case "in_batch_id":
      return ["skip", "keep_both"];
  }
}

/** Groups vault rows that share a login ID (used for the "duplicates" filter/stat). */
export function duplicateLoginIds(rows: Array<{ loginId: string }>): Set<string> {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.loginId, (counts.get(r.loginId) ?? 0) + 1);
  const out = new Set<string>();
  for (const [k, v] of counts) if (v > 1) out.add(k);
  return out;
}

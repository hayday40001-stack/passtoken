// Shared domain types for ACCOUNT VAULT

export const STATUSES = ["ready", "new_stock", "sold", "reserve", "uncategorized"] as const;
export type AccountStatus = (typeof STATUSES)[number];

export const FOLDER_COLORS = ["blue", "green", "amber", "red", "violet", "pink", "cyan", "slate"] as const;
export type FolderColor = (typeof FOLDER_COLORS)[number];

export const FOLDER_ICONS = [
  "folder", "star", "tag", "box", "archive", "shopping-bag", "gamepad", "shield", "zap", "gem", "clock", "inbox",
] as const;
export type FolderIcon = (typeof FOLDER_ICONS)[number];

export interface Folder {
  id: string;
  parentId: string | null;
  name: string;
  color: FolderColor;
  icon: FolderIcon;
  systemKey: AccountStatus | null; // default folders carry a key, but are fully editable/deletable
  defaultStatus: AccountStatus | null;
  pinned: boolean;
  favorite: boolean;
  sortOrder: number;
  lastAccessedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Account metadata — never contains the password (plaintext or ciphertext). */
export interface AccountMeta {
  id: string;
  folderId: string | null;
  seqNo: string | null;
  loginId: string;
  title: string;
  status: AccountStatus;
  tags: string[];
  notes: string;
  price: number | null;
  favorite: boolean;
  soldAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  passwordHmac: string; // keyed HMAC-SHA256, used for duplicate detection without decrypting
  importBatchId: string | null;
}

/** What gets written to storage on insert. password is ciphertext only. */
export interface AccountInsert extends AccountMeta {
  passwordCt: string;
}

export type AccountPatch = Partial<
  Pick<AccountMeta, "folderId" | "seqNo" | "loginId" | "title" | "status" | "notes" | "price" | "favorite" | "soldAt" | "tags">
> & { passwordCt?: string; passwordHmac?: string };

export type SortField = "created_at" | "updated_at" | "login_id" | "title" | "seq_no" | "sold_at";

export interface AccountQuery {
  scope: "all" | "folder" | "trash";
  folderId?: string | null;
  status?: AccountStatus[];
  tags?: string[];
  favorite?: boolean;
  duplicatesOnly?: boolean;
  search?: string;
  exact?: boolean;
  multiIds?: string[];
  dateField?: "created_at" | "updated_at" | "sold_at";
  from?: string;
  to?: string;
  sort: SortField;
  dir: "asc" | "desc";
  cursor?: string | null;
  limit: number;
}

export interface QueryPage {
  rows: AccountMeta[];
  nextCursor: string | null;
}

export interface VaultStats {
  total: number;
  ready: number;
  newStock: number;
  sold: number;
  reserve: number;
  uncategorized: number;
  folders: number;
  addedToday: number;
  addedWeek: number;
  duplicates: number;
  trash: number;
}

export type ActivityAction =
  | "create" | "update" | "move" | "status" | "delete" | "restore" | "purge" | "export" | "import"
  | "folder_create" | "folder_update" | "folder_delete" | "backup" | "restore_backup" | "copy";

export interface ActivityEntry {
  id: string;
  action: ActivityAction;
  entityType: "account" | "folder" | "vault";
  entityId: string | null;
  count: number;
  // Never contains secrets. Enforced in logActivity() and by a DB CHECK constraint.
  details: Record<string, string | number | boolean | null | string[]>;
  createdAt: string;
}

export interface KeyStoreRecord {
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string; // base64
  wrappedKey: string; // base64(iv|ciphertext) of 64 bytes vault key material
  recoverySalt: string | null;
  recoveryWrappedKey: string | null;
  version: number;
}

export type CopyPresetId = "A" | "B" | "C" | "D" | "E" | "F";

export interface UserSettings {
  language: "th" | "en";
  theme: "dark" | "light" | "system";
  copyPreset: CopyPresetId;
  customTemplate: string;
  saleHeader: string;
  defaultFolderId: string | null;
  lastUsedFolderId: string | null;
  defaultStartSeq: number;
  pageSize: number;
  autoLockMinutes: number;
  clipboardClearSeconds: number;
  lastBackupAt: string | null;
  view: "table" | "list" | "card";
}

export const DEFAULT_SETTINGS: UserSettings = {
  language: "th",
  theme: "dark",
  copyPreset: "A",
  customTemplate: "{seq}. {id} | {pass}",
  saleHeader: "พร้อมขาย",
  defaultFolderId: null,
  lastUsedFolderId: null,
  defaultStartSeq: 1,
  pageSize: 200,
  autoLockMinutes: 5,
  clipboardClearSeconds: 30,
  lastBackupAt: null,
  view: "table",
};

export interface ImportBatch {
  id: string;
  idempotencyKey: string;
  source: "paste" | "file" | "backup";
  folderId: string | null;
  total: number;
  imported: number;
  skipped: number;
  createdAt: string;
}

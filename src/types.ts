export type UserRole = 'admin' | 'member';
export type Circle = 'immediate' | 'extended';
export type CollectionStatus = 'draft' | 'published';
export type AccessMode = 'immediate' | 'family' | 'pin' | 'link';
export type DownloadMode = 'full' | 'web' | 'off';
export type PhotoVariant = 'thumb' | 'web' | 'large' | 'original';
export type MediaKind = 'photo' | 'video';
export type DomainMode = 'portal' | 'redirect';

export interface SafeUser {
  id: number;
  email: string;
  display_name: string;
  role: UserRole;
  circle?: Circle;
}

export interface SiteSettings {
  family_name?: string;
  primary_domain?: string;
  subtitle?: string;
  photographer_name?: string;
  [key: string]: unknown;
}

export interface DemoAccount {
  id: number;
  email?: string;
  display_name: string;
  role: UserRole;
  circle?: Circle;
}

export interface MeResponse {
  user: SafeUser | null;
  siteSettings: SiteSettings | null;
  demoSwitchEnabled: boolean;
  demoAccounts: DemoAccount[];
}

export interface Collection {
  id: number;
  slug: string;
  title: string;
  subtitle: string | null;
  event_date: string | null;
  location: string | null;
  status: CollectionStatus;
  access_mode: AccessMode;
  download_mode: DownloadMode;
  cover_photo_id: number | null;
  cover_focal_x: number | null;
  cover_focal_y: number | null;
  portal_slug: string | null;
  photo_count: number;
  has_pin: boolean | number;
}

export interface StudioCollection extends Collection {
  draft?: boolean | number;
  access_pin: string | null;
  hidden_count: number;
}

export interface GallerySet {
  id: number;
  collection_id: number;
  name: string;
  sort_order: number;
  photo_count: number;
}

export interface Photo {
  id: number;
  collection_id: number;
  set_id: number | null;
  set_name: string | null;
  kind: MediaKind;
  original_filename: string;
  width: number | null;
  height: number | null;
  size_bytes: number;
  taken_at: string | null;
  camera_make: string | null;
  camera_model: string | null;
  lens_model: string | null;
  focal_length: number | string | null;
  aperture: number | string | null;
  shutter_speed: string | number | null;
  iso: number | null;
  title: string | null;
  caption: string | null;
  is_hidden: boolean | number;
  sort_order: number;
  favorite_count: number;
  favorited_by_me: boolean | number;
}

export interface Comment {
  id: number;
  collection_id?: number;
  photo_id: number | null;
  user_id?: number | null;
  author_name: string;
  body: string;
  created_at: string;
  can_delete?: boolean;
}

export interface GalleryResponse {
  locked: boolean;
  collection: Collection;
  sets: GallerySet[];
  photos: Photo[];
  myFavoriteIds: number[];
  comments: Comment[];
}

export interface FavoriteToggleResponse {
  favorited: boolean;
  favoriteCount: number;
  myFavoriteIds: number[];
}

export interface UploadResponse {
  items: unknown[];
  replaced: number | unknown[];
  failed: number | unknown[];
}

export interface VisitorFavoriteSummary {
  name?: string;
  visitor_name?: string;
  display_name?: string;
  count?: number;
  photo_ids?: number[];
  photoIds?: number[];
}

export interface FavoritesSummaryResponse {
  favorites?: unknown[];
  people?: unknown[];
  summaryByVisitor: VisitorFavoriteSummary[];
  photoCounts: Record<string, number> | { photo_id: number; count: number }[];
}

// Invites are single-use links keyed by code
export interface Invite {
  code: string;
  label: string;
  circle: Circle;
  role: UserRole;
  used_at: string | null;
  used_by_name?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

export interface InvitePreview {
  label?: string | null;
  circle?: Circle;
  family_name?: string;
}

// Backed by personal_portals; the API returns DB columns plus Studio aliases
export interface StudioDomain {
  id: number;
  slug: string;
  custom_domain: string | null;
  domain_mode: DomainMode;
  portal_enabled: number;
  hostname: string;
  mode: DomainMode;
  portal_slug: string;
  enabled: boolean;
  display_name: string;
  tagline?: string | null;
  bio?: string | null;
  collection_count?: number;
}

export interface Portal {
  slug: string;
  display_name: string;
  tagline?: string | null;
  bio?: string | null;
}

export interface PortalResponse {
  portal: Portal;
  collections: Collection[];
  siteSettings: SiteSettings | null;
}

export interface PortalByHostResponse {
  matched: boolean;
  mode?: DomainMode;
  slug?: string;
  primaryDomain?: string;
}

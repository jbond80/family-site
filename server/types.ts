export type UserRole = 'admin' | 'member';
export type Circle = 'immediate' | 'extended';
export type CollectionStatus = 'draft' | 'published';
export type AccessMode = 'immediate' | 'family' | 'pin' | 'link';
export type DownloadMode = 'full' | 'web' | 'off';
export type DomainMode = 'portal' | 'redirect';
export type MediaKind = 'photo' | 'video';
export type PhotoVariant = 'thumb' | 'web' | 'large' | 'original';

export interface SiteSettings {
  id: number;
  family_name: string;
  primary_domain: string;
  subtitle: string;
  photographer_name: string;
  updated_at: string;
}

export interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  display_name: string;
  role: UserRole;
  circle: Circle;
  created_at: string;
}

export interface SafeUser {
  id: number;
  email: string;
  display_name: string;
  role: UserRole;
  circle: Circle;
}

export interface InviteRow {
  code: string;
  label: string;
  circle: Circle;
  role: UserRole;
  created_by: number | null;
  used_by: number | null;
  used_at: string | null;
  created_at: string;
}

export interface PortalRow {
  id: number;
  slug: string;
  display_name: string;
  custom_domain: string | null;
  domain_mode: DomainMode;
  portal_enabled: number;
  tagline: string;
  bio: string;
  cover_photo_id: number | null;
  created_at: string;
}

export interface CollectionRow {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  event_date: string | null;
  location: string;
  status: CollectionStatus;
  access_mode: AccessMode;
  access_pin: string | null;
  download_mode: DownloadMode;
  cover_photo_id: number | null;
  cover_focal_x: number;
  cover_focal_y: number;
  portal_slug: string | null;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export type PublicCollection = Omit<CollectionRow, 'access_pin' | 'created_by'> & {
  has_pin: boolean;
  photo_count: number;
  access_pin?: string | null;
};

export interface GallerySetRow {
  id: number;
  collection_id: number;
  name: string;
  sort_order: number;
  created_at: string;
}

export interface PhotoRow {
  id: number;
  collection_id: number;
  set_id: number | null;
  kind: MediaKind;
  original_filename: string;
  mime_type: string;
  original_path: string;
  thumb_path: string | null;
  web_path: string | null;
  large_path: string | null;
  width: number | null;
  height: number | null;
  size_bytes: number;
  taken_at: string | null;
  camera_make: string | null;
  camera_model: string | null;
  lens_model: string | null;
  focal_length: string | null;
  aperture: string | null;
  shutter_speed: string | null;
  iso: number | null;
  title: string;
  caption: string;
  is_hidden: number;
  sort_order: number;
  uploaded_by: number | null;
  created_at: string;
}

export type PublicPhoto = Omit<PhotoRow, 'original_path' | 'thumb_path' | 'web_path' | 'large_path' | 'uploaded_by'> & {
  favorite_count: number;
  favorited_by_me: boolean;
};

export interface FavoriteRow {
  id: number;
  collection_id: number;
  photo_id: number;
  user_id: number | null;
  visitor_token: string | null;
  visitor_name: string | null;
  created_at: string;
}

export interface CommentRow {
  id: number;
  collection_id: number;
  photo_id: number | null;
  user_id: number | null;
  author_name: string;
  body: string;
  created_at: string;
}

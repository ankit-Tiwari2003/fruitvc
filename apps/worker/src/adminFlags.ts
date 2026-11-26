/**
 * The switches the /admin page controls. Defined here (not in the shared
 * protocol file) so the admin feature is self-contained: it needs no change to
 * packages/shared to work.
 */
export interface AdminFlags {
  /** Master switch. Off = no new rooms, no joins, and existing calls are ended. */
  enabled: boolean;
  /** Off = nobody can create a room; people can still join rooms that already exist. */
  allowNewRooms: boolean;
  /** Off = no TURN relay credentials are handed out (direct connections only). */
  allowRelay: boolean;
  /** Shown to people when the app is closed. */
  message: string;
}

export const DEFAULT_ADMIN_FLAGS: AdminFlags = {
  enabled: true,
  allowNewRooms: true,
  allowRelay: true,
  message: "",
};

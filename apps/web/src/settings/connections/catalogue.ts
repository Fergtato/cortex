import type { ConnectionCategory } from "@cortex/core";
import type { IconName } from "@cortex/ui";

/*
 * Settings → Connections: the categories, and the services Cortex will
 * connect to but can't yet. Live connections come from modules
 * (`CortexModule.connections`) plus the shell's own (Web API, AI). When one of
 * these is built, delete it here and register the real one.
 */

export const CATEGORIES: { id: ConnectionCategory; label: string }[] = [
  { id: "media", label: "Media" },
  { id: "productivity", label: "Productivity" },
  { id: "calendar", label: "Calendars" },
  { id: "email", label: "Email" },
  { id: "smart-home", label: "Smart home" },
  { id: "health", label: "Health and fitness" },
  { id: "finance", label: "Money" },
  { id: "server", label: "Home server" },
  { id: "notify", label: "Notifications" },
  { id: "social", label: "Social and inspiration" },
  { id: "ai", label: "AI" },
  { id: "developer", label: "Developer" },
];

export interface ComingSoon {
  id: string;
  name: string;
  category: ConnectionCategory;
  icon: IconName;
  description: string;
  keywords?: string[];
}

export const COMING_SOON: ComingSoon[] = [
  // Media
  { id: "lidarr", name: "Lidarr", category: "media", icon: "music", description: "Artists and albums for the Music app, and requests from it." },
  { id: "sonarr", name: "Sonarr", category: "media", icon: "tv", description: "Adds shows from your watchlist and shows what's downloading." },
  { id: "radarr", name: "Radarr", category: "media", icon: "film", description: "Adds films from your watchlist and shows what's downloading." },
  { id: "trakt", name: "Trakt", category: "media", icon: "eye", description: "Keeps your watch history in step with Trakt, both ways." },
  { id: "spotify", name: "Spotify", category: "media", icon: "music", description: "What's playing on a dashboard, and your playlists in Music." },
  { id: "lastfm", name: "Last.fm", category: "media", icon: "music", description: "Your listening history and top artists.", keywords: ["scrobble"] },
  { id: "audiobookshelf", name: "Audiobookshelf", category: "media", icon: "book", description: "Audiobook progress in Books." },
  { id: "hardcover", name: "Hardcover", category: "media", icon: "book", description: "Keeps your reading in step with Hardcover." },
  { id: "immich", name: "Immich", category: "media", icon: "image", description: "Photos from your library in notes, boards and dashboards." },

  // Productivity
  { id: "todoist", name: "Todoist", category: "productivity", icon: "check-square", description: "Two-way sync between Todoist projects and Lists.", keywords: ["tasks", "todo"] },
  { id: "notion", name: "Notion", category: "productivity", icon: "note", description: "Imports pages into Notes and databases into Lists." },
  { id: "github", name: "GitHub", category: "productivity", icon: "code", description: "Issues and pull requests assigned to you, in Lists and widgets." },
  { id: "readwise", name: "Readwise", category: "productivity", icon: "bookmark", description: "Your highlights, saved into Notes." },
  { id: "raindrop", name: "Raindrop.io", category: "productivity", icon: "bookmark", description: "Imports your collections into Bookmarks." },
  { id: "nextcloud", name: "Nextcloud", category: "productivity", icon: "folder", description: "Files, calendars and contacts from your Nextcloud." },
  { id: "paperless", name: "Paperless-ngx", category: "productivity", icon: "archive", description: "Search and link your scanned documents.", keywords: ["documents"] },

  // Calendars
  { id: "google-calendar", name: "Google Calendar", category: "calendar", icon: "calendar", description: "Your Google calendars in Calendar, with changes both ways." },
  { id: "outlook-calendar", name: "Outlook calendar", category: "calendar", icon: "calendar", description: "Microsoft 365 and Outlook.com calendars, both ways.", keywords: ["microsoft", "office", "exchange"] },
  { id: "icloud-calendar", name: "iCloud Calendar", category: "calendar", icon: "calendar", description: "Your Apple calendars, both ways.", keywords: ["apple"] },
  { id: "caldav", name: "CalDAV", category: "calendar", icon: "calendar", description: "Any CalDAV server: Fastmail, Nextcloud, Radicale and more." },

  // Email
  { id: "gmail", name: "Gmail", category: "email", icon: "inbox", description: "Unread mail on a dashboard, and emails into Lists or Flows.", keywords: ["google", "mail"] },
  { id: "outlook-mail", name: "Outlook mail", category: "email", icon: "inbox", description: "Microsoft 365 and Outlook.com mail.", keywords: ["microsoft", "office", "exchange"] },
  { id: "imap", name: "IMAP", category: "email", icon: "inbox", description: "Any mail server: Fastmail, Proton Bridge, iCloud and more.", keywords: ["mail"] },

  // Smart home
  { id: "home-assistant", name: "Home Assistant", category: "smart-home", icon: "home", description: "Devices and scenes on dashboards, and in Flows." },
  { id: "homey", name: "Homey Pro", category: "smart-home", icon: "home", description: "Devices and Flows from your Homey, on dashboards and in Flows." },
  { id: "hue", name: "Philips Hue", category: "smart-home", icon: "bolt", description: "Lights and scenes on dashboard buttons.", keywords: ["lights"] },
  { id: "mqtt", name: "MQTT", category: "smart-home", icon: "bolt", description: "Publish and react to messages from your broker in Flows." },

  // Health and fitness
  { id: "strava", name: "Strava", category: "health", icon: "pulse", description: "Runs and rides into Health." },
  { id: "garmin", name: "Garmin Connect", category: "health", icon: "pulse", description: "Activities, sleep and heart rate into Health." },
  { id: "fitbit", name: "Fitbit", category: "health", icon: "pulse", description: "Steps, sleep and weight into Health." },
  { id: "withings", name: "Withings", category: "health", icon: "dumbbell", description: "Weight and body measurements from your scale." },
  { id: "oura", name: "Oura", category: "health", icon: "pulse", description: "Sleep and readiness into Health." },
  { id: "health-connect", name: "Health Connect", category: "health", icon: "pulse", description: "Android's shared health data, through the Cortex app.", keywords: ["android", "google fit"] },
  { id: "apple-health", name: "Apple Health", category: "health", icon: "pulse", description: "iPhone and Apple Watch data, from a Health export.", keywords: ["iphone", "watch"] },

  // Money
  { id: "open-banking", name: "Bank accounts", category: "finance", icon: "wallet", description: "Transactions straight from your bank through Open Banking (UK and EU).", keywords: ["revolut", "bank", "transactions"] },
  { id: "wise", name: "Wise", category: "finance", icon: "wallet", description: "Balances and transactions from your Wise account." },

  // Home server
  { id: "truenas", name: "TrueNAS", category: "server", icon: "archive", description: "Pools, apps and alerts on your dashboards." },
  { id: "proxmox", name: "Proxmox", category: "server", icon: "grid", description: "Virtual machines and containers, with start and stop." },
  { id: "portainer", name: "Portainer", category: "server", icon: "grid", description: "Container status, and restarts from dashboard buttons.", keywords: ["docker"] },
  { id: "uptime-kuma", name: "Uptime Kuma", category: "server", icon: "pulse", description: "Which of your services are up, on a dashboard." },
  { id: "pihole", name: "Pi-hole", category: "server", icon: "eye-off", description: "Blocked queries, and a button to pause blocking.", keywords: ["adguard", "dns"] },

  // Notifications
  { id: "ntfy", name: "ntfy", category: "notify", icon: "bell", description: "Flows notifications on your phone, self-hosted." },
  { id: "telegram", name: "Telegram", category: "notify", icon: "bell", description: "Flows messages from a Telegram bot." },
  { id: "discord", name: "Discord", category: "notify", icon: "bell", description: "Flows messages to a Discord channel." },
  { id: "pushover", name: "Pushover", category: "notify", icon: "bell", description: "Flows notifications through Pushover." },

  // Social and inspiration
  { id: "pinterest", name: "Pinterest", category: "social", icon: "pin", description: "Your boards and pins in Bookmarks, Canvas and Outfits." },
  { id: "youtube", name: "YouTube", category: "social", icon: "play", description: "Watch later and subscriptions in Bookmarks." },
  { id: "reddit", name: "Reddit", category: "social", icon: "bookmark", description: "Saved posts into Bookmarks." },
];

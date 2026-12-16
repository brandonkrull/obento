// One quiet line glyph per purpose. Never a cloud, a padlock or a shield (docs/BRAND-BRIEF.md).

import {
  Ban,
  Camera,
  Captions,
  Clapperboard,
  Download,
  Film,
  Folder,
  HardDrive,
  Inbox,
  KeyRound,
  Mail,
  MessageCircle,
  NotebookPen,
  Sparkles,
  Square,
  TextSearch,
  Tv,
  type LucideIcon,
} from "lucide-react";

const ICONS: Readonly<Record<string, LucideIcon>> = {
  photos: Camera,
  passwords: KeyRound,
  films: Film,
  files: Folder,
  mail: Mail,
  notes: NotebookPen,
  chat: MessageCircle,
  adblock: Ban,
  drives: HardDrive,
  requests: Inbox,
  tv: Tv,
  movies: Clapperboard,
  downloads: Download,
  indexers: TextSearch,
  subtitles: Captions,
  model: Sparkles,
};

export function TileIcon({ name, className = "size-5" }: { readonly name: string; readonly className?: string }) {
  const Icon = ICONS[name] ?? Square;
  return <Icon className={className} strokeWidth={1.5} aria-hidden="true" focusable="false" />;
}

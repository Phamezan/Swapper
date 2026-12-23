import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ChevronDown, X } from "@/components/icons/lucide";
import { MessageIcon } from "../ui/icons";
import { RetryImg } from "../ui/RetryImg";
import { SOURCE_ICONS } from "./model";
import type { DevNote } from "./tftPatchModel";

const triggerId = (id: string) => `${id}-note-btn`;
export const shelfId = (id: string) => `${id}-note`;

const Notes = createContext<{ open: string | null; toggle: (id: string) => void; close: () => void }>({ open: null, toggle: () => {}, close: () => {} });
export const useNotes = () => useContext(Notes);

/** One open shelf per section; Esc and × close it and hand focus back to its button. */
export function NoteScope({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const close = () => {
    if (!open) return;
    document.getElementById(triggerId(open))?.focus();
    setOpen(null);
  };
  return <Notes.Provider value={{ open, close, toggle: id => setOpen(open === id ? null : id) }}>
    <div onKeyDown={event => { if (event.key === "Escape") close(); }}>{children}</div>
  </Notes.Provider>;
}

/** Riot's mark beside a speech bubble, so a note never reads as a change card. */
export function RiotBubble({ children }: { children: ReactNode }) {
  return <>
    <RetryImg className="tft-pn-voice-mark" src={SOURCE_ICONS.Riot} alt="" />
    <div className="tft-pn-bubble">{children}</div>
  </>;
}

export function NoteToggle({ id, label = "Dev note", subject }: { id: string; label?: string; subject: string }) {
  const { open, toggle } = useNotes();
  return <Button variant="ghost" type="button" id={triggerId(id)} className="tft-pn-note-btn" aria-expanded={open === id} aria-controls={shelfId(id)}
    aria-label={label === "Dev note" ? `${subject} dev note` : undefined} onClick={() => toggle(id)}>
    <MessageIcon size={15} />{label}<ChevronDown size={15} className="tft-pn-note-chevron" aria-hidden />
  </Button>;
}

export function NoteShelf({ id, title, art, notes }: { id: string; title: string; art?: ReactNode; notes: DevNote[] }) {
  const { open, close } = useNotes();
  return <section id={shelfId(id)} className="tft-pn-voice tft-pn-shelf" aria-label={`${title} dev note`} hidden={open !== id}><RiotBubble>
    <header>
      {art}<strong>{title}</strong><span>Riot dev note</span>
      <Button variant="ghost" size="icon-sm" type="button" className="tft-pn-shelf-close" aria-label="Close dev note" onClick={close}><X size={18} aria-hidden /></Button>
    </header>
    {notes.map((note, index) => <p key={index}>{note.text.startsWith(`${title}: `) ? note.text.slice(title.length + 2) : note.text}{note.designer && <cite>{note.designer}</cite>}</p>)}
  </RiotBubble></section>;
}

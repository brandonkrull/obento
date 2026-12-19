"use client";

// An address field (To, Cc, Bcc) that suggests the people you write to as you type: ↑ ↓ to move, Enter or Tab
// to take one, Esc to close. Several addresses are separated by commas, as before; this only fills them in.

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { formatAddress } from "@/mail/compose";
import { suggest, typedAt, withChosen, type Contact } from "@/mail/contacts";

interface Props {
  readonly id: string;
  readonly name: string;
  readonly defaultValue: string;
  readonly contacts: readonly Contact[];
  readonly autoFocus?: boolean;
  readonly className: string;
}

export function AddressInput({ id, name, defaultValue, contacts, autoFocus, className }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [matches, setMatches] = useState<readonly Contact[]>([]);
  const [active, setActive] = useState(0);
  const list = `${useId()}-suggestions`;

  function update(): void {
    const field = input.current;
    if (field === null) return;
    const { text } = typedAt(field.value, field.selectionStart ?? field.value.length);
    setMatches(suggest(contacts, text, field.value));
    setActive(0);
  }

  function choose(contact: Contact): void {
    const field = input.current;
    if (field === null) return;
    const next = withChosen(field.value, field.selectionStart ?? field.value.length, formatAddress(contact));
    field.value = next.value;
    field.setSelectionRange(next.cursor, next.cursor);
    field.focus();
    setMatches([]);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (matches.length === 0 || event.metaKey || event.ctrlKey || event.altKey) return;
    const chosen = matches[active];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((active + step + matches.length) % matches.length);
    } else if ((event.key === "Enter" || event.key === "Tab") && chosen !== undefined && !event.shiftKey) {
      event.preventDefault();
      choose(chosen);
    } else if (event.key === "Escape") {
      // Closes the list only; the page's own Esc (leaving the form) waits for the next one.
      event.preventDefault();
      event.stopPropagation();
      setMatches([]);
    }
  }

  const open = matches.length > 0;
  return (
    <div className="relative min-w-0 flex-1">
      <input
        ref={input}
        id={id}
        name={name}
        defaultValue={defaultValue}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={list}
        aria-activedescendant={open ? `${list}-${active}` : undefined}
        onInput={update}
        onKeyDown={onKeyDown}
        onBlur={() => setMatches([])}
        className={className}
      />
      {open ? (
        <ul id={list} role="listbox" aria-label="Suggestions" className="absolute left-0 top-full z-30 -mt-1 w-full max-w-md overflow-hidden rounded-xl border border-line bg-card py-1 shadow-lg">
          {matches.map((contact, index) => (
            <li
              key={contact.address}
              id={`${list}-${index}`}
              role="option"
              aria-selected={index === active}
              // Pressing keeps the focus in the field, so it doesn't close before the click lands.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(contact)}
              onMouseEnter={() => setActive(index)}
              className={`flex cursor-pointer flex-col px-3 py-1.5 text-sm ${index === active ? "bg-accent-soft" : ""}`}
            >
              {contact.name ? <span className="truncate font-medium">{contact.name}</span> : null}
              <span className="truncate text-ink-soft">{contact.address}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

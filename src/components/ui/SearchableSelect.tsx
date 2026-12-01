'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useDrawer } from './DetailDrawer';

export interface SearchableOption {
  value: string;
  label: string;
  meta?: string;
}

interface Props {
  id?: string;
  label: string;
  value: string;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
}

const normalize = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export default function SearchableSelect({
  id,
  label,
  value,
  options,
  placeholder = 'Choisir…',
  searchPlaceholder = 'Rechercher…',
  emptyMessage = 'Aucun résultat.',
  onChange,
  required,
  disabled,
}: Props) {
  const drawer = useDrawer();
  const generatedId = useId();
  const controlId = id || generatedId;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selected = options.find(option => option.value === value);
  const showSearch = options.length > 5;
  const normQuery = normalize(query);
  const filtered = normQuery
    ? options.filter(option => normalize(`${option.label} ${option.meta || ''}`).includes(normQuery))
    : options;

  useEffect(() => {
    if (!open) return;
    if (showSearch) search.current?.focus();
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, showSearch]);

  function choose(next: string) {
    if (next !== value && root.current?.closest('form')) drawer?.markDirty();
    onChange(next);
    setOpen(false);
    setQuery('');
    trigger.current?.focus();
  }

  return (
    <div
      className="flag-select"
      ref={root}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          if (!open) {
            setOpen(true);
            setQuery('');
            return;
          }
          const items = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') || []);
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          if (!items.length) return;
          const nextIndex = index < 0
            ? (event.key === 'ArrowDown' ? 0 : items.length - 1)
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          items[nextIndex]?.focus();
        }
      }}
    >
      <select
        className="flag-select-validation"
        aria-hidden="true"
        tabIndex={-1}
        value={value}
        required={required}
        disabled={disabled}
        onChange={event => choose(event.target.value)}
        onInvalid={event => {
          event.preventDefault();
          trigger.current?.focus();
          setOpen(true);
        }}
      >
        <option value="">{placeholder}</option>
        {options.map(option => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
      <button
        ref={trigger}
        id={controlId}
        type="button"
        className="select-input flag-select-trigger"
        role="combobox"
        aria-label={label}
        aria-required={required}
        aria-expanded={open}
        aria-controls={`${controlId}-options`}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => {
          setOpen(prev => !prev);
          setQuery('');
        }}
      >
        <span className={selected ? undefined : 'cell-sub'}>
          {selected ? selected.label : placeholder}
        </span>
        <span className="flag-select-chevron" aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div className="flag-select-menu">
          {showSearch && (
            <input
              ref={search}
              type="search"
              className="input flag-select-search"
              aria-label={`Rechercher — ${label}`}
              placeholder={searchPlaceholder}
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (filtered[0]) choose(filtered[0].value);
                }
              }}
            />
          )}
          <div className="flag-select-options" id={`${controlId}-options`} role="listbox" aria-label={label}>
            {filtered.map(option => (
              <button
                type="button"
                role="option"
                aria-selected={option.value === value}
                className="flag-select-option"
                key={option.value}
                onMouseDown={event => event.preventDefault()}
                onClick={() => choose(option.value)}
              >
                <span>
                  {option.label}
                  {option.meta && <span className="cell-sub"> · {option.meta}</span>}
                </span>
                {option.value === value && <span className="flag-select-check" aria-hidden="true">✓</span>}
              </button>
            ))}
            {!filtered.length && <p className="flag-select-empty">{emptyMessage}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

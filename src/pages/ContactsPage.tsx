import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Contact, ContactCategory, ContactSource, Tag } from '../lib/database.types';
import { COUNTRY_BY_CODE } from '../lib/countries';
import { ContactForm } from '../features/contacts/ContactForm';
import { CustomFieldsManager } from '../features/contacts/CustomFieldsManager';
import { SuggestionsPanel } from '../features/contacts/SuggestionsPanel';
import { MergeDuplicates } from '../features/contacts/MergeDuplicates';
import { BulkEditBar } from '../features/contacts/BulkEditBar';
import { findDuplicateGroups } from '../features/contacts/matchContacts';
import { TagAssigner } from '../features/tags/TagAssigner';
import { InlineTags } from '../features/tags/InlineTags';
import { useContactTagMap, useCreateTag, useSetContactTags, useTags } from '../features/tags/useTags';
import { useGoogleQueue } from '../features/import/googleQueue';
import { LocationHistoryEditor } from '../features/mobility/LocationHistoryEditor';
import { useIsAdmin } from '../features/auth/useIsAdmin';
import { SharedHistory } from '../features/contacts/SharedHistory';
import { SOURCE_LABEL } from '../lib/sources';
import {
  useContacts,
  useCreateContact,
  useDeleteAllContacts,
  useDeleteContact,
  useFieldDefinitions,
  useUpdateContact,
  type ContactInput,
} from '../features/contacts/useContacts';

type SortKey = 'name' | 'newest' | 'oldest';

// Stable identity so a contact with no tags does not break ContactRow's memo.
const NO_TAGS: string[] = [];

export function ContactsPage() {
  const { isAdmin } = useIsAdmin();
  const { data: contacts = [], isLoading } = useContacts();
  const { data: fields = [] } = useFieldDefinitions();
  const { data: tags = [] } = useTags();
  const { data: tagMap = {} } = useContactTagMap();
  const create = useCreateContact();
  const update = useUpdateContact();
  const del = useDeleteContact();
  const delAll = useDeleteAllContacts();
  const setContactTags = useSetContactTags();
  const createTag = useCreateTag();

  const [params, setParams] = useSearchParams();
  const unplacedOnly = params.get('unplaced') === '1';
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [merging, setMerging] = useState(false);
  const [sort, setSort] = useState<SortKey>('name');
  const [sourceFilter, setSourceFilter] = useState<ContactSource | ''>('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  // Which contact the editor shows lives in the URL, so /contacts?id=... from
  // the map and the history page is the same code path as clicking a row, and
  // a refresh keeps the panel open.
  const openId = params.get('id');
  const editing = useMemo(
    () => (openId ? contacts.find((c) => c.id === openId) ?? null : null),
    [openId, contacts],
  );

  const setOpenId = useCallback(
    (id: string | null) => {
      const next: Record<string, string> = {};
      if (unplacedOnly) next.unplaced = '1';
      if (id) next.id = id;
      // replace: a row click per history entry would make Back unusable.
      setParams(next, { replace: true });
    },
    [unplacedOnly, setParams],
  );

  // The mutate functions are referentially stable, so these handlers are too -
  // which is what lets the memo on each row actually hold.
  const updateMutate = update.mutate;
  const delMutate = del.mutate;
  const setTagsMutate = setContactTags.mutate;
  const createTagMutate = createTag.mutate;

  const onOpen = useCallback((c: Contact) => { setOpenId(c.id); setAdding(false); }, [setOpenId]);
  const onCategory = useCallback(
    (id: string, category: ContactCategory) => updateMutate({ id, input: { category } }),
    [updateMutate],
  );
  const onNotes = useCallback(
    (id: string, notes: string | null) => updateMutate({ id, input: { notes } }),
    [updateMutate],
  );
  const onDelete = useCallback((id: string) => delMutate(id), [delMutate]);
  const onToggleTag = useCallback(
    (contactId: string, tagId: string) => {
      const next = new Set(tagMap[contactId] ?? NO_TAGS);
      if (next.has(tagId)) next.delete(tagId);
      else next.add(tagId);
      setTagsMutate({ contactId, tagIds: [...next] });
    },
    [tagMap, setTagsMutate],
  );
  const onCreateTag = useCallback(
    (name: string) => createTagMutate({ name, kind: 'label', color: '#6366f1' }),
    [createTagMutate],
  );

  // Set while a drag that actually crossed into a second row is in flight, so
  // the checkbox's own click (which still fires if the drag happens to end
  // back on the row it started from) does not toggle that row a second time
  // on top of what the drag already painted.
  const justDraggedRef = useRef(false);

  const onToggleSelect = useCallback((id: string) => {
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      return;
    }
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelected(new Set()), []);

  function clearAll() {
    if (contacts.length === 0) return;
    if (window.confirm(`Delete all ${contacts.length} contacts? This cannot be undone.`)) {
      delAll.mutate(undefined, { onSuccess: () => { setOpenId(null); setAdding(false); } });
    }
  }

  const unplacedCount = useMemo(
    () => contacts.filter((c) => c.current_lng == null || c.current_lat == null).length,
    [contacts],
  );
  const dupCount = useMemo(
    () => findDuplicateGroups(contacts).reduce((n, g) => n + g.length - 1, 0),
    [contacts],
  );

  function toggleUnplaced() {
    setParams(unplacedOnly ? {} : { unplaced: '1' });
  }

  // Escape closes the editor. Capture phase so a dropdown inside the form can
  // still swallow Escape first when it needs to.
  useEffect(() => {
    if (!adding && !editing) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setAdding(false);
      setOpenId(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [adding, editing, setOpenId]);

  const filtered = useMemo(() => {
    // Accent-insensitive so "Bilegt" matches "Bilégt" and vice versa.
    const norm = (s: string) =>
      s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
    const q = norm(query);
    const rows = contacts.filter((c) => {
      if (unplacedOnly && c.current_lng != null && c.current_lat != null) return false;
      if (sourceFilter && !c.sources.includes(sourceFilter)) return false;
      if (!q) return true;
      return (
        norm(c.full_name).includes(q) ||
        norm(c.current_city ?? '').includes(q) ||
        norm(c.primary_email ?? '').includes(q) ||
        norm(c.phone ?? '').includes(q) ||
        norm(c.notes ?? '').includes(q)
      );
    });
    if (sort === 'name') return rows;
    // created_at is an ISO timestamp, so string order is chronological order.
    return [...rows].sort((a, b) =>
      sort === 'newest' ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at),
    );
  }, [contacts, query, unplacedOnly, sort, sourceFilter]);

  const visibleIds = useMemo(() => filtered.map((c) => c.id), [filtered]);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  function toggleSelectAll() {
    setSelected(allVisibleSelected ? new Set() : new Set(visibleIds));
  }

  // A contact can be selected and then filtered away; only act on what is shown.
  const selectedIds = useMemo(
    () => visibleIds.filter((id) => selected.has(id)),
    [visibleIds, selected],
  );

  // Mark a whole run of rows selected (or not) by dragging over the pick
  // column instead of clicking each checkbox - mousedown starts the drag,
  // mouseenter on the way through extends it. anchor/value are only read from
  // this ref while a drag is live, so they don't need to be React state.
  const dragRef = useRef<{ anchor: number; value: boolean } | null>(null);
  // Mirrors `selected` for onRowDragStart to read without depending on it:
  // that callback is a prop on every memoised row, so keeping it stable across
  // selection changes is what keeps an unrelated row from re-rendering when
  // one row's checkbox changes. Only ever read from the mousedown handler
  // below, never during render, so syncing it a tick late is fine.
  const selectedRef = useRef(selected);
  useEffect(() => { selectedRef.current = selected; }, [selected]);

  const paintRange = useCallback(
    (from: number, to: number, value: boolean) => {
      const [lo, hi] = from <= to ? [from, to] : [to, from];
      setSelected((prev) => {
        const next = new Set(prev);
        for (let i = lo; i <= hi; i++) {
          const id = filtered[i]?.id;
          if (!id) continue;
          if (value) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    },
    [filtered],
  );

  const onRowDragStart = useCallback((index: number, id: string) => {
    dragRef.current = { anchor: index, value: !selectedRef.current.has(id) };
  }, []);

  const onRowDragEnter = useCallback(
    (index: number, e: ReactMouseEvent) => {
      const drag = dragRef.current;
      // buttons is a bitmask; 1 is the primary button. Bails out if it was
      // released outside the table, where no mouseup here caught it.
      if (!drag || !(e.buttons & 1)) return;
      justDraggedRef.current = true;
      paintRange(drag.anchor, index, drag.value);
    },
    [paintRange],
  );

  useEffect(() => {
    const onUp = () => { dragRef.current = null; };
    window.addEventListener('mouseup', onUp);
    return () => window.removeEventListener('mouseup', onUp);
  }, []);

  function handleSubmit(input: ContactInput) {
    if (editing) {
      // useUpdateContact's onMutate already writes the edit into the table
      // optimistically, on this same tick - closing here instead of waiting
      // for onSuccess is what makes Save feel instant instead of frozen for
      // the round trip. onError still rolls the row back if the save fails.
      setOpenId(null);
      update.mutate({ id: editing.id, input });
    } else {
      create.mutate(input, { onSuccess: () => setAdding(false) });
    }
  }

  return (
    <div className={adding || editing ? 'contacts-layout with-panel' : 'contacts-layout'}>
      <div className="contacts-main">
        <div className="toolbar">
          <input
            className="search-input"
            placeholder="Search name, city, email"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            // Phone keyboards otherwise capitalise and autocorrect names like
            // "Bilegt" into something that matches nothing.
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            className={unplacedOnly ? 'xk-key toggle on' : 'xk-key toggle'}
            aria-pressed={unplacedOnly}
            onClick={toggleUnplaced}
            title="Contacts without map coordinates"
          >
            Unplaced {unplacedCount}
          </button>
          <select
            className="sort-select"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as ContactSource | '')}
            title="Show contacts found in this source"
          >
            <option value="">All sources</option>
            {(Object.keys(SOURCE_LABEL) as ContactSource[]).map((s) => (
              <option key={s} value={s}>{SOURCE_LABEL[s]}</option>
            ))}
          </select>
          <select
            className="sort-select"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            title="Sort order"
          >
            <option value="name">Name A-Z</option>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
          <button className="xk-primary" onClick={() => { setAdding(true); setOpenId(null); }}>+ Add</button>
          {dupCount > 0 && (
            <button className="xk-key" onClick={() => setMerging(true)}>
              Merge dupes {dupCount}
            </button>
          )}
          <button
            className="xk-danger"
            onClick={clearAll}
            disabled={delAll.isPending || contacts.length === 0}
          >
            {delAll.isPending ? 'Clearing...' : 'Clear all'}
          </button>
        </div>

        <GoogleSyncNote />

        <SuggestionsPanel contacts={contacts} />

        {selectedIds.length > 0 && <BulkEditBar ids={selectedIds} onClear={clearSelection} />}

        {isLoading ? (
          <div className="muted">Loading...</div>
        ) : (
          <table className="contacts-table">
            <thead>
              <tr>
                <th className="pick-cell">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    title="Select all shown"
                  />
                </th>
                <th>Name</th><th>Category</th><th>City</th><th>Country</th>
                <th>Tags</th><th>Phone</th><th>Notes</th><th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c, index) => (
                <ContactRow
                  key={c.id}
                  index={index}
                  contact={c}
                  tags={tags}
                  assigned={tagMap[c.id] ?? NO_TAGS}
                  selected={selected.has(c.id)}
                  onToggleSelect={onToggleSelect}
                  onDragStart={onRowDragStart}
                  onDragEnter={onRowDragEnter}
                  onOpen={onOpen}
                  onCategory={onCategory}
                  onNotes={onNotes}
                  onDelete={onDelete}
                  onToggleTag={onToggleTag}
                  onCreateTag={onCreateTag}
                />
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="muted">
                    {contacts.length === 0
                      ? 'No contacts yet. Add one or import.'
                      : query
                        ? `No match for "${query}" among ${contacts.length} contacts.`
                        : 'No contacts match the current filters.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}

        <CustomFieldsManager fields={fields} />
      </div>

      {(adding || editing) && (
        <aside className="side-panel">
          <h3>{editing ? 'Edit contact' : 'New contact'}</h3>
          <ContactForm
            key={editing?.id ?? 'new'}
            initial={editing ?? undefined}
            fields={fields}
            busy={create.isPending || update.isPending}
            onSubmit={handleSubmit}
            onCancel={() => { setAdding(false); setOpenId(null); }}
          />
          {editing && <TagAssigner contactId={editing.id} />}
          {editing && <SharedHistory contactId={editing.id} />}
          {editing && isAdmin && <LocationHistoryEditor contactId={editing.id} />}
        </aside>
      )}

      {merging && <MergeDuplicates contacts={contacts} onClose={() => setMerging(false)} />}
    </div>
  );
}

interface RowProps {
  index: number;
  contact: Contact;
  tags: Tag[];
  assigned: string[];
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onDragStart: (index: number, id: string) => void;
  onDragEnter: (index: number, e: ReactMouseEvent) => void;
  onOpen: (c: Contact) => void;
  onCategory: (id: string, category: ContactCategory) => void;
  onNotes: (id: string, notes: string | null) => void;
  onDelete: (id: string) => void;
  onToggleTag: (contactId: string, tagId: string) => void;
  onCreateTag: (name: string) => void;
}

// Memoised so editing one contact repaints one row instead of the whole table.
const ContactRow = memo(function ContactRow({
  index,
  contact: c,
  tags,
  assigned,
  selected,
  onToggleSelect,
  onDragStart,
  onDragEnter,
  onOpen,
  onCategory,
  onNotes,
  onDelete,
  onToggleTag,
  onCreateTag,
}: RowProps) {
  return (
    <tr onClick={() => onOpen(c)} className={selected ? 'row-selected' : undefined}>
      <td
        className="pick-cell"
        title="Click, or press and drag over several rows, to select them"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={() => onDragStart(index, c.id)}
        onMouseEnter={(e) => onDragEnter(index, e)}
      >
        <input type="checkbox" checked={selected} onChange={() => onToggleSelect(c.id)} />
      </td>
      <td data-private>
        {c.full_name}
        {c.sources.map((s) => (
          <span key={s} className={`source-badge ${s}`}>{SOURCE_LABEL[s]}</span>
        ))}
      </td>
      <td onClick={(e) => e.stopPropagation()}>
        <select
          className={`cat-select ${c.category}`}
          value={c.category}
          onChange={(e) => onCategory(c.id, e.target.value as ContactCategory)}
        >
          <option value="work">work</option>
          <option value="private">private</option>
          <option value="other">other</option>
        </select>
      </td>
      <td>{c.current_city ?? '-'}</td>
      <td>{COUNTRY_BY_CODE.get(c.current_country ?? '')?.name ?? c.current_country ?? '-'}</td>
      <td>
        <InlineTags
          tags={tags}
          assigned={assigned}
          onToggle={(tagId) => onToggleTag(c.id, tagId)}
          onCreate={onCreateTag}
        />
      </td>
      <td className="phone-cell" data-private>{c.phone ?? '-'}</td>
      <td onClick={(e) => e.stopPropagation()}>
        <InlineNotes contact={c} onSave={(notes) => onNotes(c.id, notes)} />
      </td>
      <td>
        <button className="xk-ghost xk-sm row-delete" onClick={(e) => { e.stopPropagation(); onDelete(c.id); }}>
          delete
        </button>
      </td>
    </tr>
  );
});

// Google writes happen behind the save, so their result arrives here rather
// than from the mutation. Only outcomes the user can act on are shown.
function GoogleSyncNote() {
  const pending = useGoogleQueue((s) => s.pending);
  const last = useGoogleQueue((s) => s.last);
  const clear = useGoogleQueue((s) => s.clear);

  if (pending > 0) {
    return <div className="muted">Syncing {pending} change{pending > 1 ? 's' : ''} to Google...</div>;
  }
  if (!last) return null;
  if (last.result === 'failed') {
    return (
      <div className="error">
        {last.name} saved here, but Google was not updated: {last.error}{' '}
        <button className="link" onClick={clear}>dismiss</button>
      </div>
    );
  }
  if (last.result === 'updated') {
    return <div className="muted">{last.name} pushed to Google Contacts.</div>;
  }
  if (last.result === 'created') {
    return <div className="muted">{last.name} created in Google Contacts.</div>;
  }
  if (last.result === 'no-token') {
    return (
      <div className="muted">
        Saved here. Reconnect Google on the Settings page to push edits to Google Contacts.
      </div>
    );
  }
  return null;
}

function InlineNotes({ contact, onSave }: { contact: Contact; onSave: (notes: string | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(contact.notes ?? '');

  if (!editing) {
    return (
      <div className="notes-cell" onClick={() => { setValue(contact.notes ?? ''); setEditing(true); }}>
        {contact.notes ? <span>{contact.notes}</span> : <span className="muted">add note</span>}
      </div>
    );
  }
  return (
    <textarea
      className="notes-edit"
      autoFocus
      rows={2}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const next = value.trim() || null;
        if (next !== (contact.notes ?? null)) onSave(next);
      }}
    />
  );
}

// src/components/drce/editor/SectionListPanel.tsx
'use client';

import React from 'react';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Eye, EyeOff } from 'lucide-react';
import type { DRCESection, DRCEMutation, DRCEContainerSection, DRCEShape } from '@/lib/drce/schema';
import { SECTION_ICONS, SECTION_LABELS } from './sectionFactory';

interface Props {
  sections: DRCESection[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onMutate: (m: DRCEMutation) => void;
  shapes?: DRCEShape[];
  selectedShapeId?: string | null;
  onSelectShape?: (id: string) => void;
}

const SHAPE_NAMES: Record<string, string> = { rect: 'Box', ellipse: 'Circle', line: 'Line', arrow: 'Arrow', text: 'Text', image: 'Picture', qrcode: 'QR code', barcode: 'Barcode', path: 'Drawing', triangle: 'Triangle', diamond: 'Diamond', pentagon: 'Pentagon', hexagon: 'Hexagon', star: 'Star' };

function SortableItem({
  section, isSelected, onSelect, onToggle,
}: {
  section: DRCESection;
  isSelected: boolean;
  onSelect: () => void;
  onToggle: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: section.id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={[
        'flex items-center gap-1.5 px-2 py-1.5 rounded-lg cursor-pointer select-none text-sm',
        isSelected
          ? 'bg-indigo-50 dark:bg-indigo-900/40 border border-indigo-300 dark:border-indigo-600'
          : 'hover:bg-gray-50 dark:hover:bg-slate-700 border border-transparent',
        !section.visible ? 'opacity-40' : '',
      ].join(' ')}
      onClick={onSelect}
    >
      {/* Drag handle */}
      <span
        {...attributes}
        {...listeners}
        className="text-gray-400 hover:text-gray-600 cursor-grab active:cursor-grabbing"
        onClick={e => e.stopPropagation()}
      >
        <GripVertical size={14} />
      </span>

      <span className="text-base leading-none">{SECTION_ICONS[section.type] ?? '📄'}</span>
      <span className="flex-1 truncate font-medium">{SECTION_LABELS[section.type] ?? section.type}</span>

      {/* Visibility toggle */}
      <button
        type="button"
        className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
        onClick={e => { e.stopPropagation(); onToggle(); }}
        title={section.visible ? 'Hide section' : 'Show section'}
      >
        {section.visible ? <Eye size={13} /> : <EyeOff size={13} />}
      </button>
    </div>
  );
}

export function SectionListPanel({ sections, selectedId, onSelect, onMutate, shapes = [], selectedShapeId, onSelectShape }: Props) {
  const sorted = [...sections].sort((a, b) => a.order - b.order);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const activeId = String(active.id);
    const overId   = String(over.id);

    // Drop onto a container's nest zone → MOVE_SECTION into that container.
    if (overId.startsWith('nest:') && overId !== 'nest:__top__') {
      const targetContainerId = overId.slice('nest:'.length);
      if (targetContainerId === activeId) return;  // can't nest into self
      onMutate({
        type: 'MOVE_SECTION',
        sectionId: activeId,
        targetContainerId,
        position: Number.MAX_SAFE_INTEGER,
      });
      return;
    }

    // Drop onto top-level "unnest" zone → MOVE_SECTION to top level.
    if (overId === 'nest:__top__') {
      onMutate({
        type: 'MOVE_SECTION',
        sectionId: activeId,
        targetContainerId: null,
        position: Number.MAX_SAFE_INTEGER,
      });
      return;
    }

    // Default — reorder among top-level sections.
    const ids = sorted.map(s => s.id);
    const oldIdx = ids.indexOf(activeId);
    const newIdx = ids.indexOf(overId);
    if (oldIdx === -1 || newIdx === -1) return;
    const reordered = [...ids];
    const [moved] = reordered.splice(oldIdx, 1);
    reordered.splice(newIdx, 0, moved);
    onMutate({ type: 'REORDER_SECTIONS', ids: reordered });
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={sorted.map(s => s.id)} strategy={verticalListSortingStrategy}>
            <TopLevelDropZone />
            {sorted.map(section => (
              <React.Fragment key={section.id}>
                <SectionRow
                  section={section}
                  depth={0}
                  selectedId={selectedId}
                  onSelect={onSelect}
                  onMutate={onMutate}
                />
                {section.type === 'container' && (
                  <NestDropZone
                    containerId={section.id}
                    hasChildren={((section as DRCEContainerSection).children?.length ?? 0) > 0}
                  />
                )}
              </React.Fragment>
            ))}
          </SortableContext>
        </DndContext>
        {shapes.length > 0 && (
          <div className="pt-3">
            <h3 className="px-2 pb-1 text-[11px] font-semibold text-gray-500 dark:text-gray-400">Drawings, front first</h3>
            {[...shapes].reverse().map(s => (
              <div key={s.id} className={`flex items-center rounded-lg text-sm border ${s.id === selectedShapeId ? 'bg-indigo-50 dark:bg-indigo-900/40 border-indigo-300 dark:border-indigo-600' : 'border-transparent hover:bg-gray-50 dark:hover:bg-slate-700'} ${s.hidden ? 'opacity-40' : ''}`}>
                <button type="button" onClick={() => onSelectShape?.(s.id)} className="flex-1 min-w-0 text-left px-2 py-1.5 truncate text-gray-700 dark:text-gray-200">
                  {s.name ?? SHAPE_NAMES[s.type] ?? s.type}{s.type === 'text' && s.content ? <span className="text-gray-400"> · {s.content}</span> : null}
                </button>
                <button type="button" title={s.hidden ? 'Show' : 'Hide'} aria-label={s.hidden ? 'Show' : 'Hide'} className="px-2 py-1.5 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                  onClick={() => onMutate({ type: 'UPDATE_SHAPE', id: s.id, updates: { hidden: s.hidden ? undefined : true } })}>{s.hidden ? <EyeOff size={13} /> : <Eye size={13} />}</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A small drop strip rendered under each top-level container. Drag a row
 *  onto it to nest that section inside the container. */
function NestDropZone({ containerId, hasChildren }: { containerId: string; hasChildren: boolean }) {
  const { isOver, setNodeRef } = useDroppable({ id: 'nest:' + containerId });
  return (
    <div
      ref={setNodeRef}
      className={[
        'ml-3 mb-0.5 px-2 py-0.5 text-[10px] rounded border border-dashed transition-colors',
        isOver
          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300'
          : 'border-gray-200 dark:border-slate-700 text-gray-400',
      ].join(' ')}
    >
      {isOver ? 'Drop to nest inside' : (hasChildren ? 'Drop here to add inside' : 'Empty container — drop to add inside')}
    </div>
  );
}

/** Top-level "Drop here to un-nest" zone, only shown while dragging from a child. */
function TopLevelDropZone() {
  const { isOver, setNodeRef } = useDroppable({ id: 'nest:__top__' });
  return (
    <div
      ref={setNodeRef}
      className={[
        'mb-1 px-2 py-1 text-[10px] rounded border border-dashed transition-colors',
        isOver
          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300'
          : 'border-gray-200 dark:border-slate-700 text-gray-400',
      ].join(' ')}
    >
      {isOver ? 'Drop to take it out of its container' : 'Drop here to take a section out of its container'}
    </div>
  );
}

// Recursive list row — renders the section itself (sortable when at the top
// level) and, for containers, its children indented underneath (read-only
// rows, full selection + visibility-toggle). True drag-and-drop into
// containers is a separate piece of work; this gives schools the visibility
// they need today to navigate nested composition.
function SectionRow({
  section, depth, selectedId, onSelect, onMutate,
}: {
  section: DRCESection;
  depth:   number;
  selectedId: string | null;
  onSelect:   (id: string) => void;
  onMutate:   (m: DRCEMutation) => void;
}) {
  if (depth === 0) {
    return (
      <>
        <SortableItem
          section={section}
          isSelected={selectedId === section.id}
          onSelect={() => onSelect(section.id)}
          onToggle={() => onMutate({ type: 'TOGGLE_SECTION', sectionId: section.id })}
        />
        {section.type === 'container' && (section as DRCEContainerSection).children?.length > 0 && (
          <div className="ml-3 border-l border-gray-200 dark:border-slate-700 pl-2 space-y-0.5">
            {[...(section as DRCEContainerSection).children]
              .sort((a, b) => a.order - b.order)
              .map(child => (
                <SectionRow
                  key={child.id}
                  section={child}
                  depth={depth + 1}
                  selectedId={selectedId}
                  onSelect={onSelect}
                  onMutate={onMutate}
                />
              ))}
          </div>
        )}
      </>
    );
  }
  // Nested rows: no drag-handle (drag into containers is future work).
  const isSel = selectedId === section.id;
  return (
    <>
      <div
        className={[
          'flex items-center gap-1.5 px-2 py-1 rounded-md cursor-pointer select-none text-[12px]',
          isSel
            ? 'bg-indigo-50 dark:bg-indigo-900/40 border border-indigo-300 dark:border-indigo-600'
            : 'hover:bg-gray-50 dark:hover:bg-slate-700 border border-transparent',
          !section.visible ? 'opacity-40' : '',
        ].join(' ')}
        onClick={() => onSelect(section.id)}
      >
        <span className="text-sm leading-none">{SECTION_ICONS[section.type] ?? '📄'}</span>
        <span className="flex-1 truncate text-gray-700 dark:text-gray-200">
          {SECTION_LABELS[section.type] ?? section.type}
        </span>
        <button
          type="button"
          className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
          onClick={e => { e.stopPropagation(); onMutate({ type: 'TOGGLE_SECTION', sectionId: section.id }); }}
          title={section.visible ? 'Hide' : 'Show'}
        >
          {section.visible ? <Eye size={12} /> : <EyeOff size={12} />}
        </button>
      </div>
      {section.type === 'container' && (section as DRCEContainerSection).children?.length > 0 && (
        <div className="ml-3 border-l border-gray-200 dark:border-slate-700 pl-2 space-y-0.5">
          {[...(section as DRCEContainerSection).children]
            .sort((a, b) => a.order - b.order)
            .map(child => (
              <SectionRow
                key={child.id}
                section={child}
                depth={depth + 1}
                selectedId={selectedId}
                onSelect={onSelect}
                onMutate={onMutate}
              />
            ))}
        </div>
      )}
    </>
  );
}

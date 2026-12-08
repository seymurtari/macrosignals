import React, {useRef, useState} from 'react';
import {GripVertical, Palette} from 'lucide-react';
import type {KPI, TileColor} from './types';

const nextColor: Record<TileColor, TileColor> = {white: "orange", orange: "green", green: "white"};

interface Props {
  colors: Record<string, TileColor>;
  onColor: (id: string, color: TileColor) => void;
  items: KPI[];
  onOrder: (ids: string[]) => void;
  renderDetails: (item: KPI) => React.ReactNode;
}

export function KpiTiles({items, colors, onColor, onOrder, renderDetails}: Props) {
  const [target, setTarget] = useState<string | null>(null);
  const pointer = useRef<number | null>(null);

  function move(id: string, destination?: string) {
    const ids = items.map(item => item.id);
    const from = ids.indexOf(id);
    const to = destination ? ids.indexOf(destination) : -1;
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    onOrder(ids);
  }

  function tileAt(x: number, y: number) {
    return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-tile-id]')?.dataset.tileId;
  }

  function clearDrag() {
    pointer.current = null;
    setTarget(null);
  }

  return <>
    <p className="fine-print">Tap a KPI for details. Drag its handle to reorder, or focus the handle and use the arrow keys.</p>
    <div className="metric-strip" aria-label="Selected KPI details">
      {items.map((item, index) => <div key={item.id} data-tile-id={item.id} data-color={colors[item.id] ?? "white"} className={'metric-tile' + (target === item.id ? ' drop-target' : '')}>
        {renderDetails(item)}
        <button type="button" className="tile-color" aria-label={item.name + " tile color: " + (colors[item.id] ?? "white") + ". Change to " + nextColor[colors[item.id] ?? "white"]}
          title={"Change to " + nextColor[colors[item.id] ?? "white"]} onClick={() => onColor(item.id, nextColor[colors[item.id] ?? "white"])}>
          <Palette size={17}/>
        </button>
        <button type="button" className="tile-handle" aria-label={'Reorder ' + item.name} title="Drag to reorder"
          onKeyDown={event => {
            const offsets: Record<string, number> = {ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1};
            if (!(event.key in offsets)) return;
            event.preventDefault();
            move(item.id, items[index + offsets[event.key]]?.id);
          }}
          onPointerDown={event => {
            if (event.button !== 0 || pointer.current !== null) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            pointer.current = event.pointerId;
            setTarget(item.id);
          }}
          onPointerMove={event => {
            if (pointer.current !== event.pointerId) return;
            if (event.clientY < 55) window.scrollBy(0, -20);
            else if (event.clientY > window.innerHeight - 55) window.scrollBy(0, 20);
            setTarget(tileAt(event.clientX, event.clientY) ?? null);
          }}
          onPointerUp={event => {
            if (pointer.current !== event.pointerId) return;
            move(item.id, tileAt(event.clientX, event.clientY));
            clearDrag();
          }}
          onLostPointerCapture={clearDrag} onPointerCancel={clearDrag}>
          <GripVertical size={17}/>
        </button>
      </div>)}
    </div>
  </>;
}

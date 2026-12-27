import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { composeHeightmap, panelBase, type HeightmapData } from '../relief/heightmap';
import { usePaint } from '../paint/PaintContext';
import { fieldFromHeightmap, fieldFromMesh, fieldFromPlates, sampleField, type FrontField } from './field';
import { actualPlan, estimatePlan, planNotes, type Plan, type PlanNote } from './plan';

interface PlanValue {
  /** Front view of the subject the estimates and previews are drawn from. */
  field: FrontField;
  /** Estimate from the brief and the field; what-if comparisons are made against this. */
  estimate: Plan;
  /** The plan to show: the generated numbers when they are current, the estimate otherwise. */
  plan: Plan;
  notes: PlanNote[];
  /** The photo's composed depth, shared so the photo bench does not compute it twice. */
  composed: HeightmapData | null;
}

const Ctx = createContext<PlanValue | null>(null);

function useDebounced<T>(value: T, ms: number): T {
  const [held, setHeld] = useState(value);
  useEffect(() => { const id = setTimeout(() => setHeld(value), ms); return () => clearTimeout(id); }, [value, ms]);
  return held;
}

export function PlanProvider({ children }: { children: React.ReactNode }) {
  const { settings, mesh, reliefBase, mask, result, stale } = useStore();
  const paint = usePaint();
  const photo = settings.inputMode === 'relief';
  const r = settings.relief;

  // Only the settings that shape the depth itself recompute it; size and stock do not.
  // A whole panel of fins needs no picture: with none, an empty base of the panel's shape stands in.
  // A painted portrait has no depth to compose: its plates come ready made.
  const base = photo && !paint.on ? reliefBase ?? (r.field !== 'none' ? panelBase(r) : null) : null;
  // A panel's grid follows its shape, and a subject is placed on it, so those count too.
  const panelShape = photo && r.field !== 'none' ? `${r.finishedWidth}x${r.panelHeight}` : '';
  const composed = useMemo(
    () => base ? composeHeightmap(base, { settings: r, mask: base.blank ? null : mask, preview: false }) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, mask, r.invert, r.blackPoint, r.whitePoint, r.gamma, r.blurPx, r.backgroundThreshold, r.depthFloor,
      r.field, panelShape, r.subjectSize, r.subjectX, r.subjectY, r.wavePattern, r.waveHeight, r.waveCount, r.waveAngle, r.waveSeed, r.subjectStep]
  );

  // Dragging the rotation rings fires many updates; rasterise the model once they settle.
  const rotation = useDebounced(settings.rotationDeg, 180);
  const view = settings.buildMode === 'statue' ? settings.sliceAxis : 'wall';
  const meshField = useMemo(
    () => !photo && mesh ? fieldFromMesh(mesh.geometry, rotation, view) : null,
    [photo, mesh, rotation, view]
  );

  const plates = useMemo(() => paint.on && paint.planned ? fieldFromPlates(paint.planned.map, paint.planned.stack, !paint.art ? 'plain' : paint.sample ? 'sample' : undefined) : null, [paint.on, paint.planned, paint.art, paint.sample]);
  const field = useMemo<FrontField>(() => {
    if (plates) return plates;
    if (composed) return { ...fieldFromHeightmap(composed, r.backgroundThreshold), blank: !!base?.blank };
    return meshField ?? sampleField();
  }, [plates, composed, base, meshField, r.backgroundThreshold]);

  const estimate = useMemo(() => estimatePlan(settings, field), [settings, field]);
  const actual = useMemo(() => result && !stale ? actualPlan(result, settings) : null, [result, stale, settings]);
  const plan = actual ?? estimate;
  const notes = useMemo(() => planNotes(plan, settings, field), [plan, settings, field]);

  const value = useMemo(() => ({ field, estimate, plan, notes, composed }), [field, estimate, plan, notes, composed]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePlan() {
  const value = useContext(Ctx);
  if (!value) throw new Error('usePlan must be inside PlanProvider');
  return value;
}

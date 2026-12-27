import { useMemo, useState } from 'react';
import { useStore } from '../../store';
import { hasThroughRods, rodMapSvg, rodTotals } from '../../export/rodmap';
import { usePlan } from '../../plan/PlanContext';
import { effectiveMode, fraction } from '../../plan/plan';
import { hardwareText, piecesText, sizeText, weightText } from '../../plan/format';
import type { WarningItem } from '../../types';
import { NumberField } from '../NumberField';
import { Disclosure } from '../ui';

const ORDER: Record<WarningItem['severity'], number> = { error: 0, warning: 1, info: 2 };
const TITLE: Record<WarningItem['severity'], string> = { error: 'Fix before cutting', warning: 'Check before cutting', info: 'Good to know' };

/** Manufacturing checks from the last generation, worst first. Tapping one selects the part it is about. */
export function Checks() {
  const { result, stale, dispatch } = useStore();
  const [showInfo, setShowInfo] = useState(false);
  if (!result) return null;
  const warnings = [...result.warnings].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  const groups = (['error', 'warning', 'info'] as const).map(sev => ({ sev, items: warnings.filter(w => w.severity === sev) })).filter(g => g.items.length);
  return <div className="checks" aria-label="Checks">
    {stale && <p className="hint stale">From the last generation. Settings have changed since.</p>}
    {!warnings.length && <p className="hint ok">Nothing to flag.</p>}
    {groups.map(g => <div key={g.sev} className={`check-group ${g.sev}`}>
      {g.sev === 'info'
        ? <button type="button" className="check-title" aria-expanded={showInfo} onClick={() => setShowInfo(v => !v)}><span>{TITLE[g.sev]}</span><b>{g.items.length}</b><i>{showInfo ? 'Hide' : 'Show'}</i></button>
        : <div className="check-title"><span>{TITLE[g.sev]}</span><b>{g.items.length}</b></div>}
      {(g.sev !== 'info' || showInfo) && <ul>
        {g.items.slice(0, 60).map(w => <li key={w.id}>
          {w.partId || w.layerIndex != null
            ? <button type="button" onClick={() => { if (w.layerIndex != null) dispatch({ type: 'selectLayer', index: w.layerIndex }); if (w.partId) dispatch({ type: 'selectPart', id: w.partId }); }}>{w.message}</button>
            : <span>{w.message}</span>}
        </li>)}
      </ul>}
    </div>)}
  </div>;
}

/** Where each rod goes, drawn from the generated slabs. The same drawing goes into the download. */
function RodMap() {
  const { result, stale, projectName } = useStore();
  const svg = useMemo(() => result && !stale && hasThroughRods(result) ? rodMapSvg(result, `${projectName || 'Piece'}: rod map`) : '', [result, stale, projectName]);
  if (!result || !svg) return null;
  const totals = rodTotals(result);
  return <Disclosure title="Rod map" summary={`${totals.count} rods, ${(totals.totalLength / 12).toFixed(1)} ft`}>
    <img className="rod-map" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={`Side view of the slabs with the ${totals.count} rods marked and a cut list`}/>
    <p className="hint">Each rod runs through the slabs listed for it, with a spacer in every gap and a nut on each end. The map is in the download as an SVG to print.</p>
  </Disclosure>;
}

/** After generating: what came out, what to check, and the settings that shape the inside of the parts. */
export function SlicesPanel() {
  const { settings, patchSettings, result, stale, dispatch } = useStore();
  const { plan } = usePlan();
  const mode = effectiveMode(settings);
  const photo = settings.inputMode === 'relief';
  const wallArt = mode !== 'statue';
  const setWall = (patch: Partial<typeof settings.wallArt>) => patchSettings({ wallArt: { ...settings.wallArt, ...patch } });
  const hardware = hardwareText(plan);
  const actual = plan.basis === 'actual';
  // A painted portrait is glued up solid: nothing to hollow, nowhere to pin.
  const painted = !!plan.cuts;
  // Slabs with gaps between them are held by rods through their bodies, not by glue.
  const spaced = mode === 'slabs' && settings.wallArt.mount !== 'slots' && settings.wallArt.slabGap > 0;

  return <div className="step-panel">
    <section className="group">
      <h2>{result ? (stale ? 'Last result' : 'What came out') : 'Not sliced yet'}</h2>
      {result
        ? <dl className="facts">
          <div><dt>Pieces</dt><dd>{actual ? piecesText(plan) : `${result.layers.filter(l => l.parts.some(p => p.role !== 'backer')).length} ${plan.pieceWord}s`}{actual && plan.extraParts ? (painted ? ' and the board' : ' and a backer') : ''}</dd></div>
          {actual && <div><dt>Size</dt><dd>{sizeText(plan)}</dd></div>}
          {actual && <div><dt>Weight</dt><dd>{weightText(plan.weightLb)}</dd></div>}
          {actual && <div><dt>{hardware.label}</dt><dd>{hardware.value}{hardware.detail && <small>{hardware.detail}</small>}</dd></div>}
        </dl>
        : <p className="hint">Generate to see the piece in 3D. Drag to turn it, pinch to zoom, tap a part to select it.</p>}
      <Checks/>
    </section>

    <RodMap/>

    {!painted && <Disclosure title="Hollowing" summary={settings.hollowEnabled ? `on, ${settings.wallThickness} in walls` : 'off'}>
      <label className="toggle"><input type="checkbox" checked={settings.hollowEnabled} onChange={e => patchSettings({ hollowEnabled: e.target.checked })}/><span>Cut away the wood nobody will see</span></label>
      {mode === 'slabs' && settings.wallArt.slabGap > 0 && settings.hollowEnabled && <p className="hint">With gaps between slabs, hollow pockets show from the side.</p>}
      <NumberField label="Wall left standing" value={settings.wallThickness} min={0.05} onChange={n => patchSettings({ wallThickness: n })}/>
      <NumberField label="Glue overlap" hint="between neighbours" value={settings.overlapMargin} min={0} onChange={n => patchSettings({ overlapMargin: n })}/>
      <NumberField label={mode === 'terraced' ? 'Solid layers at the wall' : 'Solid layers at the bottom'} value={settings.bottomSolidCaps} min={0} step={1} suffix="" onChange={n => patchSettings({ bottomSolidCaps: Math.round(n) })}/>
      <NumberField label={mode === 'terraced' ? 'Solid layers at the front' : 'Solid layers at the top'} value={settings.topSolidCaps} min={0} step={1} suffix="" onChange={n => patchSettings({ topSolidCaps: Math.round(n) })}/>
    </Disclosure>}

    {painted ? null : mode === 'slabs' && settings.wallArt.mount === 'slots'
      ? <Disclosure title="Backer and tabs" summary={`${fraction(settings.wallArt.tabLength)} in tabs, ${fraction(settings.wallArt.bitDiameter)} in bit`}>
        <NumberField label="Tab length" hint="along the fin" value={settings.wallArt.tabLength} min={0.5} step={0.25} onChange={n => setWall({ tabLength: Math.max(0.5, n) })}/>
        <NumberField label="Rows no further apart than" hint="more rows hold a fin straighter" value={settings.wallArt.tabRowSpacing} min={2} step={1} onChange={n => setWall({ tabRowSpacing: Math.max(2, n) })}/>
        <NumberField label="Router bit" hint="the one cutting the slots" value={settings.wallArt.bitDiameter} min={0.03} step={0.0625} onChange={n => setWall({ bitDiameter: Math.max(0.03, n) })}/>
        <NumberField label="Slot clearance" hint="added to the slot's width" value={settings.wallArt.slotClearance} min={0} step={0.005} onChange={n => setWall({ slotClearance: Math.max(0, n) })}/>
        <p className="hint">Slots are drawn longer than the tabs by two bit widths, so the bit's round corners clear. Cut one slot and one tab from scrap first and adjust the clearance until a tab goes in with a light tap.</p>
      </Disclosure>
      : mode === 'slabs'
      ? <Disclosure title={spaced ? 'Rods and spacers' : 'Rods and back strip'} summary={`${fraction(settings.wallArt.rodHoleDiameter)} in holes${settings.wallArt.backerPlate ? ', backer plate' : ''}`}>
        {spaced && <p className="hint">Slabs that stand apart hang on their rods alone, so the rods run through the slabs: two along the back edge, the rest spread so no edge is far from one. A spacer in every gap sets the spacing and nuts on the ends clamp the stack.</p>}
        <NumberField label="Rod hole" hint={spaced ? '9/32 suits 1/4 in rod' : 'drill size for your rod'} value={settings.wallArt.rodHoleDiameter} min={0.05} step={0.001} onChange={n => setWall({ rodHoleDiameter: n })}/>
        {spaced && <NumberField label="Furthest from a rod" hint="smaller adds rods" value={settings.wallArt.rodReach} min={1.5} max={12} step={0.5} onChange={n => setWall({ rodReach: Math.max(1.5, Math.min(12, n)) })}/>}
        <NumberField label="Hidden strip at the back" hint="holds the rods and numbers" value={settings.wallArt.backZoneDepth} min={0.2} onChange={n => setWall({ backZoneDepth: n })}/>
        {photo && <NumberField label="Depth at the edges" hint="thinnest the piece gets" value={settings.relief.baseDepth} min={0} onChange={n => dispatch({ type: 'relief', value: { baseDepth: n } })}/>}
        <NumberField label="Hole to edge" value={settings.dowelEdgeClearance} min={0} onChange={n => patchSettings({ dowelEdgeClearance: n })}/>
        <label className="toggle"><input type="checkbox" checked={settings.wallArt.backerPlate} onChange={e => setWall({ backerPlate: e.target.checked })}/><span>Add a backer plate to hang it by</span></label>
      </Disclosure>
      : <Disclosure title={wallArt ? 'Pins' : 'Dowels'} summary={`${fraction(settings.dowelDiameter)} in`}>
        <NumberField label={wallArt ? 'Pin diameter' : 'Dowel diameter'} value={settings.dowelDiameter} min={0.05} onChange={n => patchSettings({ dowelDiameter: n })}/>
        <NumberField label="Boss around a hole" hint="added where a layer is thin" value={settings.dowelBossDiameter} min={settings.dowelDiameter} onChange={n => patchSettings({ dowelBossDiameter: n })}/>
        <NumberField label="Hole to edge" value={settings.dowelEdgeClearance} min={0} onChange={n => patchSettings({ dowelEdgeClearance: n })}/>
      </Disclosure>}

    <Disclosure title="Part numbers" summary={`${settings.textHeight} in tall`}>
      <NumberField label="Number height" value={settings.textHeight} min={0.1} onChange={n => patchSettings({ textHeight: n })}/>
      {wallArt && <p className="hint">{spaced
        ? 'Numbers go in the strip along the back edge where they fit, and otherwise on the face of the slab, which only shows from the side.'
        : 'Numbers are etched only where the next piece covers them. A part with no hidden spot is left blank and listed above.'}</p>}
    </Disclosure>
  </div>;
}

import { useState } from 'react';
import { Scissors } from 'lucide-react';
import { METRICS, PixelExtraction } from '../../lib/pixels';
import { ExtractOptions, ExtractProgress } from '../../lib/extract';
import { PURITY_DEFAULT, S2_CE90_M, S2_FWHM_M } from '../../lib/purity';
import { ZONE_CLASSES } from '../../lib/legend';
import { Button, ErrorNote, Field, inputClass, PrereqNote, ProgressBar, Stat, StopButton } from '../ui';

/**
 * Step 3: sort every pixel of the fields into pure and mixed, with the Pixel
 * Grid Designer's model of what a Sentinel-2 pixel sees.
 */

interface PixelsStepProps {
  extraction: PixelExtraction | null;
  busy: boolean;
  progress: ExtractProgress | null;
  error: string | null;
  sceneCount: number;
  selectedCount: number;
  /** Fields whose footprint falls under the fetched imagery. */
  coveredCount: number;
  /** The selection changed since these pixels were extracted. */
  stale: boolean;
  onRun: (opts: ExtractOptions) => void;
  onCancel: () => void;
}

const pct = (v: number) => `${Math.round(v * 100)} %`;

export default function PixelsStep(props: PixelsStepProps) {
  const x = props.extraction;
  const [metric, setMetric] = useState(x?.metric ?? 'NDVI');
  const [threshold, setThreshold] = useState(x?.threshold ?? PURITY_DEFAULT);
  const [hold, setHold] = useState(x ? x.holdCe90 !== null : false);
  const [allCovered, setAllCovered] = useState(x?.allCovered ?? true);

  const needsSelection = !allCovered && props.selectedCount === 0;
  const canRun = props.sceneCount > 0 && !needsSelection;

  return (
    <>
      {props.sceneCount === 0 ? (
        <PrereqNote message="Fetch a Sentinel-2 time series in step 2 first." />
      ) : needsSelection ? (
        <PrereqNote message="Select at least one polygon in step 1, or tick all fields under the imagery." />
      ) : null}
      {props.stale && (
        <PrereqNote message="The selection changed since these pixels were extracted. Extract again to match it." />
      )}

      <div className="grid grid-cols-2 gap-2">
        <Field label={`Pure from · ${pct(threshold)}`}>
          <input
            type="range"
            min={0.5}
            max={0.99}
            step={0.01}
            value={threshold}
            onChange={e => setThreshold(Number(e.target.value))}
            className="w-full accent-sky-500"
          />
        </Field>
        <Field label="Metric">
          <select className={inputClass} value={metric} onChange={e => setMetric(e.target.value)}>
            {METRICS.map(m => (
              <option key={m.value} value={m.value}>
                {m.value}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <p className="text-[11px] leading-relaxed text-slate-600">
        A pixel is pure when {pct(threshold)} of its signal comes from its own field, Sentinel-2 blur of {S2_FWHM_M} m
        FWHM. The others are mixed, named after what blurs into them.
      </p>

      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
        <input type="checkbox" checked={hold} onChange={e => setHold(e.target.checked)} className="accent-sky-500" />
        Pure only if it holds within the CE90 ({S2_CE90_M} m)
      </label>

      <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-400">
        <input
          type="checkbox"
          checked={allCovered}
          onChange={e => setAllCovered(e.target.checked)}
          className="mt-0.5 accent-sky-500"
        />
        <span>
          All fields under the imagery
          {props.sceneCount > 0 && <span className="text-slate-500"> ({props.coveredCount.toLocaleString()})</span>}, not
          only the {props.selectedCount.toLocaleString()} selected
        </span>
      </label>

      <div className="flex gap-2">
        <Button
          onClick={() => props.onRun({ metric, threshold, holdCe90: hold ? S2_CE90_M : null, allCovered })}
          busy={props.busy}
          disabled={!canRun}
          className="flex-1"
        >
          <Scissors className="h-3.5 w-3.5" />
          Sort the pixels
        </Button>
        {props.busy && <StopButton onClick={props.onCancel} />}
      </div>

      {props.busy && props.progress && (
        <ProgressBar current={props.progress.done} total={props.progress.total} message={props.progress.label} />
      )}
      <ErrorNote message={props.error} />

      {x && (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-2">
            {ZONE_CLASSES.map((z, code) => (
              <Stat key={z.key} label={z.short} value={x.counts[code].toLocaleString()} accent={z.color} />
            ))}
            <Stat label="Dates" value={x.dates.length} />
            <Stat label="Fields" value={x.fields.length.toLocaleString()} />
          </div>
          <p className="text-[11px] text-slate-600">
            {x.metric} · pure from {pct(x.threshold)}
            {x.holdCe90 !== null ? ` · holds within ${x.holdCe90} m` : ''}
          </p>
          <div className="max-h-36 overflow-y-auto rounded-md border border-white/10">
            <table className="w-full table-fixed text-left text-[11px]">
              <thead className="sticky top-0 bg-[#11151a] text-slate-500">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">Field</th>
                  <th className="w-14 px-2 py-1.5 text-right font-medium text-emerald-400">Pure</th>
                  <th className="w-14 px-2 py-1.5 text-right font-medium text-rose-400">Mixed</th>
                </tr>
              </thead>
              <tbody className="text-slate-400">
                {x.fields.map(f => (
                  <tr key={f.key} className="border-t border-white/5">
                    <td className="truncate px-2.5 py-1" title={f.label}>
                      {f.label}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">{f.counts[0].toLocaleString()}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{(f.total - f.counts[0]).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * The UI layer's contracts: what node cannot execute, but can read or fake.
 *
 * The other three suites drive the engine, which is plain TypeScript and runs
 * under node as it ships. The rules here live inside React components and a
 * timer, so there is nothing to call: the ORDER three setters are applied in,
 * the fact that one expression's fallback is unreachable, whether the number a
 * sentence prints is the number it ranked on. Each of them was a real defect
 * that typechecked, passed every other suite, and shipped.
 *
 * So two kinds of check live here. Source assertions, in the spirit of the house
 * style check in design-import-regress: read the file and assert the shape the
 * reasoning depends on. And behaviour against fakes, for persist.ts, which does
 * have callable functions but only against a localStorage.
 *
 * A source assertion is a blunt instrument and will false-alarm on an innocent
 * refactor. That is the trade: it points at the file and says what the rule was,
 * which is better than the silence these three defects shipped under.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.resolve(ROOT, f), 'utf8');
const BUILD = path.join(ROOT, 'node_modules/.persist-regress');

let bad = 0;
const ok = (name, cond, extra = '') => {
  if (!cond) bad++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
};
const check = ok;

// persist.ts imports react for usePersistentState, so it is transpiled under
// node_modules for that bare specifier to resolve, exactly as the other suites do.
fs.rmSync(BUILD, { recursive: true, force: true });
{
  const rel = 'src/pixel-grid/persist.ts';
  const js = transformSync(read(rel), { loader: 'ts', format: 'esm' }).code;
  const dest = path.join(BUILD, rel.replace(/\.ts$/, '.mjs'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, js);
}
const { writeSaved, readSaved, saveRefusal } = await import(path.join(BUILD, 'src/pixel-grid/persist.mjs'));

console.log('\nU1. persist.ts tells a full store from a store that keeps nothing');
/** A localStorage that refuses any value longer than `limit` characters. */
const store = (limit = Infinity) => {
  const m = new Map();
  return {
    m,
    get length() { return m.size; },
    key: i => [...m.keys()][i] ?? null,
    getItem: k => (m.has(k) ? m.get(k) : null),
    removeItem: k => { m.delete(k); },
    setItem: (k, v) => {
      if (String(v).length > limit) {
        const e = new Error('quota');
        e.name = 'QuotaExceededError';
        throw e;
      }
      m.set(k, String(v));
    },
  };
};
const use = value => Object.defineProperty(globalThis, 'localStorage', { value, configurable: true, writable: true });

{
  /**
   * The bug: writeSaved returns false for every rejection, and the import panel
   * turned that one false into "this trial is too large". In a private window
   * that sentence is wrong and unactionable: a three-plot file is refused just
   * as a 5,000-plot one is, and every other setting is equally unsaved.
   */
  const big = { plots: Array.from({ length: 40 }, (_, i) => ({ id: i })) };

  // A store with a real quota: the big value is refused, a small one is not.
  use(store(120));
  ok('a value over the quota is refused', writeSaved('importedDesign', big) === false);
  ok('... and the refusal is about THIS value', saveRefusal() === 'value-too-big');
  ok('... while a small companion key still saves', writeSaved('threshold', 85) === true);
  ok('... and the refused key is forgotten, not left stale', readSaved('importedDesign', () => true) === undefined);
  ok('... and the probe leaves nothing behind', ![...localStorage.m.keys()].some(k => k.includes('probe')),
    [...localStorage.m.keys()].join(' '));

  // A store that refuses everything (a private window, storage off by policy).
  use(store(0));
  ok('a one-element design is refused too', writeSaved('importedDesign', { plots: [1] }) === false);
  ok('... but the refusal is about the BROWSER, not the file', saveRefusal() === 'no-storage');
  ok('... which is also true of a two-character setting', writeSaved('threshold', 85) === false && saveRefusal() === 'no-storage');

  // A store that throws on plain access (some SecurityError policies).
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { const e = new Error('blocked'); e.name = 'SecurityError'; throw e; },
  });
  ok('storage that throws on access is refused, and softly', writeSaved('threshold', 85) === false);
  ok('... and reads the same way', saveRefusal() === 'no-storage');
  ok('... and readSaved still returns undefined rather than throwing', readSaved('threshold', () => true) === undefined);

  // The point of the whole fix: the two situations are distinguishable.
  use(store(120));
  const quota = saveRefusal();
  use(store(0));
  ok('the two refusals are told apart', quota !== saveRefusal(), `${quota} vs ${saveRefusal()}`);
}

console.log('\nU1b. a trial angle applies its turn, shift and field together (PixelGridApp.tsx)');
{
  /**
   * The bug: setAngle set the turn synchronously and deferred the shift and the
   * field behind a 250 ms debounce. All three are separate persisted keys, so a
   * reload inside that window came back with the new turn, the old angle's
   * shift and the old footprint, and nothing re-stakes on load.
   *
   * Not runnable from node (a React component plus a timer), so the fix is
   * pinned where it lives: the three setters must all sit inside the scheduled
   * job, after everything in it that can throw.
   */
  const src = fs.readFileSync(path.join(ROOT, 'src/pixel-grid/PixelGridApp.tsx'), 'utf8');
  const start = src.indexOf('setAngle: (deg: number) => {');
  const body = start < 0 ? '' : src.slice(start, src.indexOf('\n    },', start));
  ok('setAngle is where it was', body.length > 0);

  const cut = body.indexOf('scheduleStake(');
  const head = body.slice(0, cut), job = body.slice(cut);
  ok('the stake is still deferred', cut > 0);
  // The one synchronous branch left is the early return for "no plan, no grid",
  // where there is nothing to stake and nothing to set a field from.
  const headSetters = head.split('\n').filter(l => /set(ImportedTurn|ImportedShift|FieldFromTrial)\(/.test(l));
  ok('nothing is applied before the stake except the no-plan early return',
    headSetters.every(l => l.includes('return;')), headSetters.join(' | '));

  const at = s => job.indexOf(s);
  ok('the turn is applied inside the job', at('setImportedTurn(turn)') > 0);
  ok('... after the projection that can throw', at('toLngLat.forward') > 0 && at('toLngLat.forward') < at('setImportedTurn(turn)'));
  ok('... after the stake that decides the shift', at('stakeOnGrid(') > 0 && at('stakeOnGrid(') < at('setImportedTurn(turn)'));
  ok('the shift follows it immediately', at('setImportedShift(shift)') > at('setImportedTurn(turn)'));
  ok('and the field follows that', at('setFieldFromTrial(') > at('setImportedShift(shift)'));
  // Nothing between the first and the last setter may compute anything: a throw
  // there is what leaves two of the three keys saved and the third stale.
  const landing = job.slice(at('setImportedTurn(turn)'), at('setFieldFromTrial(') + 40);
  ok('nothing computes between them', !/(proj4|stakeOnGrid|rotateImportedPlan|\.map\(|throw )/.test(landing), landing.replace(/\s+/g, ' '));
  // A throw from the timer reaches no error boundary, so the job catches its own.
  ok('the job reports a failure instead of throwing out of the timer',
    /catch \(e\)/.test(job) && /setImportError\(/.test(job));
}

console.log('\nU2. step 3 states NO purity: it lives in one place, the step-4 ladder');
const simStep = read('src/pixel-grid/steps/SimStep.tsx');
const controls = read('src/pixel-grid/steps/controls.tsx');
const useSim = read('src/pixel-grid/use-simulation.ts');

// The step-3 card used to carry its own purity headline, count and advisory
// notes. That was a SECOND place the number lived, and every time the ladder's
// definition moved the card had to be moved with it or the page said two
// things: 62% on the ladder beside 47% on the Purity tab for the same pure
// pixels. The card now describes the trial and nothing else. These checks fail
// if a purity line, its notes or the plumbing that fed them come back.
const summaries = controls.slice(controls.indexOf('export function BlockSummary('),
  controls.indexOf('/**', controls.indexOf('export function ImportedSummary(') + 10));
check('neither summary card renders a purity headline', !/<Resolving\b/.test(summaries) && !/function Resolving\b/.test(controls));
check('nor the advisory notes that explained it',
  !/const note =/.test(summaries) && !/narrower than one pixel/.test(summaries) && !/Lowering the purity threshold/.test(summaries));
check('nor takes the props that fed them',
  !/\bpurePct\b/.test(summaries) && !/\bresolving\b/.test(summaries) && !/\bthreshold\b/.test(summaries));
check('step 3 passes none of them down',
  !/resolving=\{/.test(simStep) && !/purePct=\{/.test(simStep) && !/const fieldSim =/.test(simStep));
check('and no capped-grid line apologises for a purity the card never states',
  !/no trial-wide purity to state here/.test(simStep));
check('and the hook no longer computes a card-only purity', !/const resolving = useMemo/.test(useSim));

console.log('\nU2b. one sampling-position control, not two, and its effect is where purity lives');
{
  const grid = read('src/pixel-grid/use-grid.ts');
  const gridStep = read('src/pixel-grid/steps/GridStep.tsx');
  const sweepSrc = read('src/pixel-grid/PcaSweep.tsx');
  const pcaStep = read('src/pixel-grid/steps/PcaStep.tsx');
  const useSim2 = read('src/pixel-grid/use-simulation.ts');
  // A rung of the ladder is computed in ladder-step.ts, on the page or in a worker.
  const rungSrc = read('src/pixel-grid/ladder-step.ts');

  // The PSF offset duplicated the geolocation error and moved nothing: a KNOWN
  // uniform shift is cancelled by the placement search sliding the trial, and
  // the UNKNOWN part is exactly what geoErrM describes. Its saved value must not
  // be read either, or an old offset with no control left keeps shifting every
  // simulation unseen.
  check('there is no PSF offset control', !/psfOff/.test(gridStep) && !/>Offset</.test(gridStep));
  check('and its saved value is no longer read', !/usePersistentState\('psfOff/.test(grid));
  check('and no simulation is fed a user offset', !/offX: psfOff|offY: psfOff/.test(useSim2));

  // Geolocation error used to show only in the step 3 card, which exists only
  // for block and imported trials: on a strip design it moved nothing at all.
  // It now shows on every ladder panel, for every layout.
  // What a rung reports under a geolocation error is the SET that survives it,
  // not a range of counts: on a 15 m plot at a 3.5 m CE90 the count stays 64 to
  // 77 at every placement while only 16 of the 64 nominal pixels are pure at
  // all of them. The shifts go out to the CE90 and are NOT clamped to half a
  // pixel, because a pixel chosen by its coordinates is not periodic.
  check('the ladder computes the robust set for each rung, out to the CE90',
    /const \{ lands, hopeless \} = landings\(layoutL, ce90\);/.test(rungSrc) && /heldMask\(mixed, lands\.length, /.test(rungSrc)
    && !/shiftSamples\(geoErrM/.test(useSim2) && !/shiftSamples\(/.test(rungSrc));
  // heldMask is robustMask asked a placement at a time, each one only about the
  // pixels still standing: the same set, without simulating what cannot matter.
  check('each placement is asked only about the pixels still pure at every one before it',
    /for \(let s = 0; s < placements && hold\.left\(\) > 0; s\+\+\) hold\.take\(verdictAt\(s, hold\.alive\)\);/.test(read('src/pixel-grid/resolving.ts'))
    && /if \(alive\[k\] && verdict\[k\] !== nominal\[k\]\) \{ alive\[k\] = 0; left--; \}/.test(read('src/pixel-grid/resolving.ts')));
  // The note's own number: one effective spot, sigma_eff in quadrature.
  check('and the across-image mean under sigma_eff, as the note does',
    /Math\.hypot\(rung\.sigmaX, sigGeoM \/ r\)/.test(rungSrc) && /sigGeoM = ce90Exact > 0 \? ce90Exact \/ CE90_TO_SIGMA : 0/.test(rungSrc));
  check('skipped past the widest kernel the engine is allowed elsewhere', /Math\.max\(effX, effY\) <= 5/.test(rungSrc));
  check('only when the CE90 is above zero', /if \(ce90 > 0 && resolvingPct != null\)/.test(rungSrc));
  // The note takes sigma_geo = GSD / 3 when no accuracy is known. The CE90 was
  // a flat 0 by default, so no geolocation error was applied unless the reader
  // knew to add one. It follows GSD / 3 until a value is typed, and because it
  // follows the pixel size each rung of the ladder computes its own.
  {
    const g = read('src/pixel-grid/use-grid.ts');
    // "since we have delivered values for ce 90 for all sattelite i think we can remove all mentions of the
    // default one" (2026-11-22): as delivered, or a figure typed. The note's third of a pixel is not offered.
    check('the CE90 is each satellite\'s own figure as delivered until one is typed, never a third of a pixel',
      /usePersistentState\('geoTyped',/.test(g) && /sourceCe90\(id, res, \{ auto: false, manualM: geoManual, provider: !geoTyped \}\)/.test(g)
      && !/usePersistentState\('geoAuto'/.test(g) && !/usePersistentState\('geoProvider'/.test(g));
    check('a browser that was on the old default, or had set nothing, opens as delivered',
      /readSaved<boolean>\('geoAuto', isBool\) === false && readSaved<boolean>\('geoProvider', isBool\) !== true, isBool\);/.test(g));
    check('typing a value is what leaves "as delivered"', /setGeoErrM = useCallback\(\(v: number\) => \{ setGeoTyped\(true\); setGeoManual\(v\); \}/.test(g));
    check('each rung uses the CE90 of its own pixel size', /const ce90Exact = ce90At\(r\);\s*const ce90 = Math\.round\(ce90Exact \* 100\) \/ 100;/.test(rungSrc)
      && /const ce90At = \(res: number\) => rungCe90\(ctx, rung\.id, res\);/.test(rungSrc)
      && /sourceCe90\(id, res, \{ auto: ctx\.geoAuto, manualM: ctx\.geoManual, provider: ctx\.geoProvider \}\)/.test(rungSrc)
      && /ce90M: ce90 > 0 \? ce90 : undefined/.test(rungSrc));
    check('and one button is the way back to it', /onClick=\{setGeoDelivered\} disabled=\{!geoTyped \|\| !source\.geo\}/.test(read('src/pixel-grid/steps/GridStep.tsx'))
      && />\s*As delivered\s*<\/button>/.test(read('src/pixel-grid/steps/GridStep.tsx')) && !/>\s*Default\s*<\/button>/.test(read('src/pixel-grid/steps/GridStep.tsx')));
  }
  check('every sample goes through the SAME share rule as the rung it qualifies',
    (rungSrc.match(/plantedShare\(/g) || []).length >= 2 && !/0\.8 \* geo/.test(rungSrc));
  check('each panel prints what stays pure within the CE90, never a bare 0%',
    /within CE90 <span[^>]*>\{pct0\(c\.geoRobust\)\}<\/span>/.test(sweepSrc) && !/geoLo|geoHi/.test(sweepSrc));
  // The tooltips of the Across satellites card were removed on request (2026-11-25: "remove the tooltips in
  // the accros sattelit table"): its panels, rows, cells and toggle carry none.
  check('the Across satellites card has no tooltips, in its table, its charts or its toggle',
    !/title=/.test(sweepSrc) && !/title=/.test(read('src/pixel-grid/ResTable.tsx'))
    && !/title=\{v === 'table'/.test(read('src/pixel-grid/steps/PcaStep.tsx')));
  // The fewest pixels a plot keeps was a line on each panel ("min 4 px / plot",
  // "16/16 plots empty") and the table's last column ("0 in 16/16"). It read
  // as a riddle and was removed on request on 2026-11-24, with its hover lines.
  // The count is still worked out: Suggest a design reads it (row.plots).
  const tableSrc = fs.readFileSync(path.join(ROOT, 'src/pixel-grid/ResTable.tsx'), 'utf8');
  const shown = sweepSrc.replace(/\{\/\*[\s\S]*?\*\/\}|\/\*[\s\S]*?\*\/|\/\/.*$/gm, '') + tableSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  check('no panel and no table row gives the fewest pixels a plot keeps',
    !/px \/ plot|plots empty|fewest px|t\.none|in each plot|per plot: minimum|c\.plots|s\.plots/.test(shown));
  // The closed form left the panel for its tooltip when the plot-size card arrived; the tooltips went on
  // 2026-11-25, and with them every figure a panel does not show.
  check('a panel carries only the figures it shows',
    !/minPlotM|nEff|plantCount|contrastDead|geoErrM/.test(sweepSrc.slice(sweepSrc.indexOf('const toCharts'), sweepSrc.indexOf('const charts = useMemo'))));
  // Six or seven lines of caption stood over each small chart.
  check('a panel\'s caption is one short line that never wraps',
    (sweepSrc.match(/whitespace-nowrap px-0\.5 font-mono text-\[12px\] leading-tight tracking-tight/g) || []).length === 1);
  // 90 % is the note's pure pixel. At 100 % a Gaussian never clears, so the
  // answer was set by where the kernel is cut off: 0 pure pixels on Pleiades
  // where the note counts 20.
  check('the threshold defaults to the note\'s 90 % and 100 is not offered',
    /usePersistentState\('threshold', 90, inRange\(50, 99\)\)/.test(useSim2)
    // The Purity field of the Design section since the slider's fold went (2026-11-24).
    && /onChange=\{setThreshold\} min=\{50\} max=\{99\} unit="%"/.test(read('src/pixel-grid/steps/SimStep.tsx')));
  check('and step 4 hands the panels no error to label a tooltip with, since they have none', !/geoErrM=\{geoErrM\}/.test(pcaStep));
  check('and step 3 no longer carries a second range', !/GeoSpread/.test(read('src/pixel-grid/steps/controls.tsx')) && !/geoSpread/.test(useSim2));
}

console.log('\nU2c. the trial angle accepts negative values, and nothing hand-rolls the axis test');
{
  const useSim3 = read('src/pixel-grid/use-simulation.ts');
  const controls3 = read('src/pixel-grid/steps/controls.tsx');
  check('the saved angle admits the anticlockwise half', /usePersistentState\('rotation', 0, inRange\(-90, 90\)\)/.test(useSim3));
  check('and so does the control', /min=\{-90\} max=\{90\}/.test(controls3));
  // One mod-90 helper, not a copy per file: the hand-written form reads -3.6 as
  // aligned, which switched the whole comparison off for a trial that was not.
  // Since 2026-11-25 the steps no longer ask (every trial is compared with its best placement); the shell does.
  for (const f of ['src/pixel-grid/steps/PcaStep.tsx', 'src/pixel-grid/steps/SimStep.tsx', 'src/pixel-grid/use-simulation.ts', 'src/pixel-grid/PixelGridApp.tsx']) {
    check(`${f.split('/').pop()} never hand-rolls the axis test`, !/Math\.min\(angle, 90 - angle\)/.test(read(f)));
  }
  check('and the shell asks the shared helper', /alignedWithin\(p - q, 0\.05\)/.test(read('src/pixel-grid/PixelGridApp.tsx')));
}

console.log('\nU3. the aligned-vs-drawn verdict reads the number it prints, both ways');
{
  const src = fs.readFileSync(path.join(ROOT, 'src/pixel-grid/steps/PcaStep.tsx'), 'utf8');

  // (1) The ranking rules, lifted from the source and run, not reimplemented.
  // BOTH directions: the verdict used to compute only `worse`, so it had no
  // word for better and the kindest thing it could say about the aligned
  // placement was "never more than 2 points behind", even where it won by 29.
  const tie = Number(src.match(/const TIE_POINTS = ([\d.]+)\s*;/)[1]);
  const predOf = name => src.match(new RegExp(`const ${name} = rows\\.filter\\((x => [^)]*?)\\)\\.map`))?.[1];
  const betterSrc = predOf('better'), worseSrc = predOf('worse');
  ok('the verdict ranks in BOTH directions', !!betterSrc && !!worseSrc, `better: ${betterSrc} | worse: ${worseSrc}`);
  const better = new Function('TIE_POINTS', `return (${betterSrc});`)(tie);
  const worse = new Function('TIE_POINTS', `return (${worseSrc});`)(tie);
  ok('a point of purity is a tie in either direction',
    better({ drawn: 50, aligned: 50.5 }) === false && worse({ drawn: 50, aligned: 49.5 }) === false, `TIE_POINTS=${tie}`);
  ok('a real gain is called better, and a real drop worse',
    better({ drawn: 38, aligned: 67 }) === true && worse({ drawn: 50, aligned: 39 }) === true);
  ok('and one pair is never both', !(better({ drawn: 38, aligned: 67 }) && worse({ drawn: 38, aligned: 67 })));

  // (2) Everything the rules read must be printed beside them. The rule is not
  // WHICH quantity, it is that they are the same quantity. They used to be
  // repeated in a sentence under eighteen small charts; the ladder is a table
  // now, with both placements' figures in every row, and the sentence under it
  // is the verdict alone. So the rule is checked against the table: what the
  // verdict ranks on (the share, or what holds within the CE90) is a column of
  // it, for each placement, at every size.
  const table = fs.readFileSync(path.join(ROOT, 'src/pixel-grid/ResTable.tsx'), 'utf8');
  const para = src.slice(src.indexOf('{/* The verdict of the comparison, in one sentence.'));
  const sentence = para.slice(0, para.indexOf('</p>'));
  const ranked = [...new Set([...`${betterSrc} ${worseSrc}`.matchAll(/x\.(\w+)/g)].map(m => m[1]))];
  ok('the verdict ranks on the two placements\' own figures', ranked.length === 2 && ranked.includes('drawn') && ranked.includes('aligned'), `ranks on ${ranked.join(', ')}`);
  ok('and both are printed, for both placements, in every row of the table above it',
    /<span>\{share\(s\)\}<\/span>\s*\{anyHeld && <span>\{held\(s\)\}<\/span>\}/.test(table)
    && /\{group\(s, 0, onPick\)\}\s*\{group\(pairWith\[k\], 1, onPickPair\)\}/.test(table)
    && src.indexOf('<ResTable') < src.indexOf('{/* The verdict of the comparison, in one sentence.'));
  ok('as the percentages a rung holds, never a figure borrowed from elsewhere',
    /s\.resolvingPct\.toFixed\(0\)\}%/.test(table) && /\{pct0\(s\.geoRobust\)\}/.test(table) && /it computes nothing/.test(table));

  // (3) The sentence can actually SAY better, not only "behind".
  ok('the sentence has a branch that says the other placement gives more',
    /comparison\.better\.length > 0/.test(sentence) && /\$\{other\} more/.test(sentence)
    && /const other = 'best placement gives';/.test(src));

  // (4) The margin in the words is the margin in the rule.
  ok('the tie margin the panel prints comes from the constant it ranks with',
    /\$\{TIE_POINTS\}/.test(sentence) && !/\b3%/.test(sentence));

  // (5) The counts, both or neither, in the units the panels show. Trial-pixel
  // totals used to be printed here, a THIRD denominator beside shares over
  // planted crop, which is the currency mix this page has shipped twice.
  // The counts were one hover away on each cell until the table's tooltips were removed (2026-11-25).
  ok('each placement\'s cell shows its own shares, and the sentence quotes no count',
    /\{group\(s, 0, onPick\)\}/.test(table) && /\{group\(pairWith\[k\], 1, onPickPair\)\}/.test(table) && !/title=/.test(table) && !/Pure/.test(sentence.replace(/pure crop/g, '')));
  ok('and no trial-pixel total is quoted beside the shares', !/trial pixels/.test(sentence) && !/trial pixels/.test(table));

  // (6) It leads with the size where the placements differ most.
  ok('the headline pair is the one that differs most, not merely the first',
    /rows\.reduce\(\(a, b\) => \(Math\.abs\(b\.aligned - b\.drawn\) > Math\.abs\(a\.aligned - a\.drawn\)/.test(src));

  // (7) Sampled rungs are judged too. Excluding them, together with the rung on
  // the map, hid every informative size on a large field and left a 0% against
  // 0% pair as the whole verdict beneath panels reading 38% against 67%.
  ok('sampled rungs are not thrown out of the comparison',
    !/own\.partial \|\| al\.partial\) return \[\]/.test(src) && /sampled: !!\(own\.partial \|\| al\.partial\)/.test(src));
  ok('nor is the rung currently on the map', !/own\.current \|\|/.test(src));
  // Marked on its row, and the mark is named on the documentation page (its hover line went with the tooltips, 2026-11-25).
  ok('and a sampled rung says it was sampled, on its own row',
    /\{s\.res\} m\{s\.partial \? ' ◦' : null\}/.test(table)
    && /<dt>◦<\/dt><dd>Counted on the central part of a large field\.<\/dd>/.test(fs.readFileSync(path.join(ROOT, 'pixel-grid-docs.html'), 'utf8')));

  // (8) With a geolocation error set it judges the WORST cases. The nominal is
  // one draw, and for a staked placement it is the lucky draw by construction:
  // on a 50 m plot trial at 10 m the verdict called staking better on 182
  // against 225 pure pixels where the worst cases were 177 against 180.
  ok('with a geolocation error it ranks what survives it, not the nominals',
    // Judged within the CE90 when the satellites compared have one, whatever the selected one has (Neon, 2026-11-25).
    /const worstCase = sweep \? sweep\.some\(s => \(s\.ce90M \?\? 0\) > 0\) : geoErrM > 0;/.test(src) &&
    /if \(worstCase\) \{[\s\S]{0,200}drawn: own\.geoRobust, aligned: al\.geoRobust/.test(src));
  ok('and prints the robust pure counts, not the nominal ones',
    /drawnPure: own\.geoRobustPure \?\? NaN, alignedPure: al\.geoRobustPure \?\? NaN/.test(src));
  ok('a rung whose robust share is missing is left out, never judged on its nominal beside robust ones',
    /if \(own\.geoRobust == null \|\| al\.geoRobust == null\) return \[\];/.test(src));
  ok('the sentence says which basis it compared on, and the nominal stands beside it in the table',
    /\{worstCase \? 'On the pixels that hold within the CE90, ' : ''\}/.test(sentence)
    && /<span className="text-right">pure<\/span>/.test(table) && /\{anyHeld && <span className="text-right">CE90<\/span>\}/.test(table));
  ok('a tie is stated plainly, with the tolerance it was judged at',
    /two placements are within \$\{TIE_POINTS\} points for every one of/.test(sentence));

  const sweepSrc = fs.readFileSync(path.join(ROOT, 'src/pixel-grid/PcaSweep.tsx'), 'utf8');
  ok('and the ladder panels are labelled with the same quantity, a percentage',
    /c\.resolvingPct\.toFixed\(0\)\}%/.test(sweepSrc));
  ok('and the pure-pixel count is printed beside it, never the share alone',
    /fmt\(c\.pureCount\)\}px/.test(sweepSrc));
  ok('and an unmeasurable rung is named, not rounded to 0%',
    /resolvingPct === null \? 'n\/a'/.test(sweepSrc));
}


console.log('\nU4. a ladder panel reports its OWN rung, never the chart it borrows');
{
  const src = read('src/pixel-grid/PcaSweep.tsx');
  const body = src.slice(src.indexOf('const toCharts'), src.indexOf('const charts = useMemo'));
  const ret = body.slice(body.lastIndexOf('return {'));

  // The big chart IS lent to the panel at the displayed size, on purpose: the
  // picture must not change when a thumbnail is picked. What must not be
  // borrowed is any NUMBER, because it is a different measurement (the whole
  // field, sometimes subsampled, against the rung's own trial extent). A panel
  // worth 49% read 50% for exactly as long as it was the size on screen, so
  // clicking along the ladder moved the figures it was being read for.
  ok('the drawing may still come from the big chart', /isActive \? activeSim! : s/.test(body));
  for (const field of ['purePct', 'pureCount', 'partial']) {
    const m = ret.match(new RegExp(field + ':\\s*([^,\\n]+)'));
    ok(`${field} is read off the rung, not the borrowed chart`,
      !!m && !/activeSim|isActive/.test(m[1]), m ? m[1].trim() : 'not returned');
  }
  // And the stub for the size the big chart is drawing carries no number at all,
  // rather than the chart's: it gets its own once the idle pass has built it.
  ok('the not-yet-built rung shows no number rather than the chart\'s',
    /purePct: NaN, pureCount: NaN, partial: false/.test(body));
}


console.log('\nU5. a number field is typed into, not fought with');
{
  const src = read('src/pixel-grid/steps/controls.tsx');
  const fn = src.slice(src.indexOf('function NumField'), src.indexOf('function NumField') + 3000);
  const input = fn.slice(fn.indexOf('<input type="number"'), fn.indexOf('className={FIELD}'));

  // The box shows the DRAFT while one is being typed. Rendering the committed
  // number straight back is what made the field impossible to empty: clearing
  // it parses to NaN, nothing is reported, and React puts the old number back.
  ok('the box renders the draft, falling back to the number the page holds',
    /value=\{draft \?\? String\(value\)\}/.test(input));

  // Typing must not commit. It used to call onChange on every keystroke, so
  // "23.5" re-ran the simulation four times, and a design takes several fields.
  const onChange = input.slice(input.indexOf('onChange='), input.indexOf('onBlur='));
  ok('typing sets the draft and never calls onChange straight through',
    /setDraft\(raw\)/.test(onChange) && !/onChange\(/.test(onChange), 'onChange handler');

  // Clamping belongs on commit. Applied per keystroke it rewrote half-typed
  // numbers: a field with a minimum of 5 turned a leading "2" into "5".
  const commit = fn.slice(fn.indexOf('const commit ='), fn.indexOf('return ('));
  ok('the clamp lives in commit, not in the keystroke handler',
    /Math\.max\(min, Math\.min\(max, v\)\)/.test(commit) && !/Math\.min\(max/.test(onChange));
  ok('an unparseable or empty draft commits nothing and falls back',
    /if \(!Number\.isFinite\(v\)\) return;/.test(commit));

  // The three ways an edit finishes, and the one that abandons it.
  ok('blur commits', /onBlur=\{e => commit\(e\.target\.value\)\}/.test(input));
  ok('Enter commits', /'Enter'[\s\S]{0,80}commit\(/.test(input));
  ok('Escape drops the draft without committing',
    /'Escape'[\s\S]{0,80}setDraft\(null\)/.test(input) &&
    !/'Escape'[\s\S]{0,80}commit\(/.test(input));
  ok('a pause commits too, so the spinner arrows act without being tabbed out of',
    /setTimeout\(\(\) => commit\(raw\), NUM_COMMIT_DELAY\)/.test(onChange));
  ok('and the pending timer is dropped when the panel goes away',
    /useEffect\(\(\) => stop, \[\]\)/.test(fn));
}


console.log('\nU6. a measured PSF reproduces the FWHM it was measured at');
{
  const src = read('src/pixel-grid/sensors.ts');
  // psf is a sigma in PIXELS, so the metres it claims are psf * 2.355 * res.
  // These six were fitted on the PHENET images themselves; a published MTF
  // describes the instrument, this describes the product, and for the tasked
  // sensors the two differ by a factor of two to four. Pinned so a later edit
  // cannot quietly put the flattering spec figures back.
  const MEASURED = [
    ['s2-10', 10, 14.0], ['planet', 3, 11.66], ['wv', 1.6, 2.0],
    ['wv-ps', 0.4, 1.1], ['pleiades', 2, 5.0], ['pleiades-ps', 0.5, 3.0],
  ];
  // The FWHM itself is what the row carries, turned into a sigma by one rule: a
  // sigma kept to two decimals gave 13.9 m back for Sentinel-2's 14.
  for (const [id, res, fwhm] of MEASURED) {
    const row = new RegExp(`\\{ id: '${id}',[^}]*?res: ([0-9.]+),[^}]*?psf: measured\\(([0-9.]+), ([0-9.]+)\\),`).exec(src);
    if (!row) { check(`${id} is still a source`, false); continue; }
    const gotRes = parseFloat(row[1]);
    check(`${id} at ${res} m carries the measured ${fwhm} m FWHM`,
      gotRes === res && parseFloat(row[2]) === fwhm && parseFloat(row[3]) === res, `${gotRes} m, ${row[2]} m over ${row[3]} m pixels`);
  }
  check('one rule turns a measured FWHM into a sigma in pixels, with the note\'s 2.3548',
    /const FWHM_PER_SIGMA = 2\.3548;/.test(src) && /const measured = \(fwhmM: number, res: number\): number => fwhmM \/ FWHM_PER_SIGMA \/ res;/.test(src));
  // Nothing under the picker: what a pansharpened row flatters is said on the documentation page (2026-11-22).
  check('the two pansharpened rows the note measured are named as such, and the documentation says what they are sharp in',
    /note: 'Pansharpened\. Measured FWHM 1\.1 m\.' \}/.test(src) && /note: 'Pansharpened\. Measured FWHM 3 m\.' \}/.test(src)
    && !/\bwarn\b/.test(src) && !/source\.warn/.test(read('src/pixel-grid/steps/GridStep.tsx'))
    && /but only its panchromatic band is/.test(read('pixel-grid-docs.html')) && /use the native row of the same satellite/.test(read('pixel-grid-docs.html'))
    && /about 1 m was measured for this tool/.test(read('pixel-grid-docs.html')));
  // A link would be a fabrication: the note is not published.
  check('and says it was measured rather than linking somewhere it is not',
    /const SRC_PHENET = \{ label: 'measured on PHENET images at Mauguio and Toulouse' \};/.test(src) && !/SRC_PHENET = \{ url/.test(src));
  // The panel says measured or published and links nowhere: the sources are the documentation's.
  // Said on the FWHM row of Every source of blur since the line under the controls was removed (2026-11-24).
  check('the panel says which of the two a blur is, with no link, and neither it nor the documentation cites the note',
    /note=\{optFrom === 'measured' \? 'measured' : optFrom === 'published' \? 'published MTF' : optFrom === 'assumed' \? 'assumed MTF' : undefined\}/.test(read('src/pixel-grid/steps/GridStep.tsx'))
    && !/r = FWHM\/GSD = \{/.test(read('src/pixel-grid/steps/GridStep.tsx'))
    && !/psfSrc\.url/.test(read('src/pixel-grid/steps/GridStep.tsx')) && !/\bnote\b/i.test(read('pixel-grid-docs.html').replace(/<style[\s\S]*?<\/style>/g, ''))
    && !/by the note|the note's/.test(read('src/pixel-grid/steps/GridStep.tsx').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')) && !/the note's closed form asks/.test(read('src/pixel-grid/ResTable.tsx')));
  // Pansharpened sharpness is spatial, borrowed from the panchromatic band.
  check('and the native MS row is the one offered first',
    src.indexOf("id: 'wv'") < src.indexOf("id: 'wv-ps'")
    && src.indexOf("id: 'pleiades'") < src.indexOf("id: 'pleiades-ps'"));
}

console.log('\nU7. the blur budget adds variances, and owns up to the box');
{
  const grid = read('src/pixel-grid/use-grid.ts');
  const step = read('src/pixel-grid/steps/GridStep.tsx');

  // Independent spreads add in VARIANCE, not in width. Summing the widths would
  // overstate every total, because a spread one way as often meets a shift the
  // other way as the same way.
  check('the effective spot is a quadrature sum, never a sum of widths',
    /effSigmaXM = Math\.hypot\(psfSigmaXM, geoSigmaM\)/.test(grid)
    && /effSigmaYM = Math\.hypot\(psfSigmaYM, geoSigmaM\)/.test(grid));
  // Providers publish CE90, the radius holding 90 % of a Rayleigh radial miss.
  check('and the geolocation figure is read as a CE90, not as a sigma',
    /export const CE90_TO_SIGMA = 2\.1460;/.test(read('src/pixel-grid/resolving.ts'))
    // From the figure before it is rounded for display: the default is then the note's third of a pixel exactly.
    && /const ce90Exact = ce90At\(psfRes, sourceId\);\s*const geoErrM = Math\.round\(ce90Exact \* 100\) \/ 100;\s*const geoSigmaM = ce90Exact > 0 \? ce90Exact \/ CE90_TO_SIGMA : 0;/.test(grid)
    // ONE constant: the budget and the ladder must not each carry their own.
    && !/const CE90_TO_SIGMA/.test(grid));
  // The pixel footprint (GSD / sqrt(12)) was listed in the panel and explained on
  // the documentation page; both were removed on request on 2026-11-24. The
  // engine still raises a blur typed below it (simulate.ts spotSigma).
  check('the pixel footprint is mentioned neither in the panel nor on the documentation page',
    !/boxSigmaM/.test(grid) && !/footprint|σ simulated|sqrt\(12\)/i.test(step) && !/footprint|√12|σ simulated/i.test(read('pixel-grid-docs.html')));

  // Both a measured FWHM and a published MTF at Nyquist are SYSTEM figures that
  // already contain the detector, so the box is a second helping of it. Only a
  // typed sigma may legitimately be lens-only.
  // The engine follows the same rule: a blur that is a spot is read with no square under it.
  check('the box is never added to a blur, in the budget or in the simulation',
    !/boxDoubleCounts/.test(grid) && !/boxDoubleCounts/.test(step) && !/Math\.hypot\(optX, box\)/.test(step)
    && /if \(followsSpot\(sensor\)\) \{\s*const spot = spotCovers\(/.test(read('src/pixel-grid/simulate.ts')));
  check('and the panel says which of the four the sigma came from: measured, published, assumed or typed',
    /'measured' \| 'published' \| 'assumed' \| 'typed'/.test(step)
    // A blur typed over the satellite's own is the reader's: the panel went on calling it measured.
    && /optFrom=\{!ownBlur\(p\.gridApi\) \? 'typed' : source\.psfMeasured \? 'measured' : source\.psfAssumed \? 'assumed' : source\.psfSrc \? 'published' : 'typed'\}/.test(step)
    && /const ownBlur = \(\{ sigmaX, sigmaY, source \}: StepProps\['gridApi'\]\): boolean =>\s*Math\.abs\(sigmaX - source\.psf\) < 1e-6 && Math\.abs\(sigmaY - source\.psf\) < 1e-6;/.test(step));

  // The simulation reads a pixel with the spot alone, never with the geolocation error.
  check('the documentation says the simulation does not blur by the geolocation error',
    /The simulation does not include σ<sub>geo<\/sub> in the blur/.test(read('pixel-grid-docs.html')));
  // The minimum plots left the panel on request (2026-11-24): the closed form's
  // row and the whole "Minimum plot, worst placement" block. The documentation keeps them.
  check('no minimum plot is in the list, and the documentation still explains each',
    !/noteFigures|minPlotSideM|Minimum plot, worst placement/.test(step.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))
    && !['name="central pixel"', 'name="registered to ½ px"', 'name="any pixel, swept"', 'name="on a 2 m grid"', 'name="largest pixel for L"', 'name="centred pixel"', 'name="random placements"', 'name="min. plot, any pixel"'].some(s => step.includes(s))
    && ['Min. plot, any pixel', 'Central pixel', 'Any pixel, swept', 'Largest pixel for L', 'Random placements'].every(t => read('pixel-grid-docs.html').includes(`<dt>${t}</dt>`)));
  // The grid placement and signal blocks left the list on request (2026-11-24); the documentation keeps their terms.
  check('the list has no grid placement and no noise row', !/name="grid phase"|name="grid rotation"|name="noise"|<Head>Grid placement|<Head>Signal/.test(step)
    && ['Grid phase', 'Grid rotation', 'Noise'].every(t => read('pixel-grid-docs.html').includes(`<dt>${t}</dt>`)));
  // One list, every source, at the current setting: blur, what it costs, where
  // the grid and the image sit, the signal noise, and what is NOT simulated.
  // In the PHENET note's own terms and symbols, so a figure here can be read
  // straight against the note: GSD, FWHM, r, the three sigmas, epsilon,
  // the buffer b, the pure core L - 2b and the any-pixel minimum plot.
  check('the list uses the note\'s terms and symbols',
    ['"GSD"', '"FWHM"', '"r = FWHM/GSD"', '"pure core L − 2b"']
      .every(n => step.includes(`name=${n}`))
    && ['σ<sub>PSF</sub>', 'σ<sub>geo</sub>', 'σ<sub>eff</sub>'].every(n => step.includes(n))
    // k left the panel on request (2026-11-24) and stays on the documentation page.
    && step.includes('<Row name="buffer b" val={m(b)} />') && !/<Row name="k"|buffer b = k/.test(step)
    && read('pixel-grid-docs.html').includes('<dt>k</dt>')
    && /Threshold <span className="normal-case">ε<\/span> = \{100 - threshold\} %/.test(step) && / id="not-simulated"/.test(read('pixel-grid-docs.html')));
  // "remove the mentions of alpha" (2026-11-24): the MTF at Nyquist is no row of the list, and no entry of the documentation.
  check('alpha, the MTF at Nyquist, is neither in the list nor in the documentation',
    !/name="α"/.test(step) && !/MTF at Nyquist/.test(step) && !/0\.890/.test(step)
    && !/<dt>α<\/dt>/.test(read('pixel-grid-docs.html')) && !/0\.890/.test(read('pixel-grid-docs.html')) && !/gen:alpha/.test(read('pixel-grid-docs.html')));
  // A name and a figure per row, and nothing on hover: every term's definition
  // is on the documentation page ("remove all additional info" whose place is
  // in the documentation, 2026-11-22). The counts catch a row whose term the
  // page does not define.
  {
    const list = step.slice(step.indexOf('function VarianceSources'), step.indexOf('function GridStepBody'));
    const docs = read('pixel-grid-docs.html');
    const rows = (list.match(/<Row name=/g) || []).length;
    check('every row of the list is a name and a figure, with nothing on hover', rows >= 9 && !/\btip=/.test(list) && !/Explain/.test(list), `${rows} rows`);
    const terms = ['GSD', 'FWHM', 'r = FWHM / GSD', 'k', 'Buffer b = k σ<sub>eff</sub>', 'Pure core L − 2b', 'Min. plot, any pixel',
      'Grid phase', 'Grid rotation', 'Noise', 'Central pixel', 'Registered to ½ px', 'Any pixel, swept', 'On a 2 m grid', 'Largest pixel for L', 'Centred pixel', 'Random placements'];
    const missing = terms.filter(t => !docs.includes(`<dt>${t}</dt>`));
    check(`and the documentation defines each of them${missing.length ? `: not ${missing.join(', ')}` : ''}`, missing.length === 0 && /<dt>σ<sub>PSF<\/sub>, σ<sub>geo<\/sub>, σ<sub>eff<\/sub><\/dt>/.test(docs));
  }
  check('what the simulation leaves out is named on the documentation page, and no longer in the list',
    ['Per-band FWHM', 'Heavier tails', 'Variance between replicates', 'Other grid rotations'].every(t => read('pixel-grid-docs.html').includes(`<dt>${t}</dt>`))
    && !/Not simulated/.test(step));
  // A table of labels and numbers. It was a column of explanatory sentences,
  // which read as generated text rather than as an instrument.
  check('as a table of numbers, with no sentence in it',
    !/Conservative, not correct|what is really convolved|wherever the grid falls/.test(step));
  // The smallest plot left the list on request (2026-11-24); the buffer is still there.
  check('the buffer follows the threshold in force',
    /bufferK\(threshold \/ 100\)/.test(step));

  // The export carried geometry only, so the pixels worth trusting never left
  // the screen.
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  check('the shapefile carries the verdict per pixel, the robust set included',
    /name: 'PURE', values: v\.pure/.test(shell) && /name: 'PURE_CE90', values: v\.robust/.test(shell)
    && /exportAttrsRef\.current\?\.\(grid\)/.test(grid));
  check('cut down by the same mask as the cells it describes',
    /values: kept \? kept\.map\(k => f\.values\[k\]\) : f\.values/.test(grid));
}

// The plot size a trial needs. The page could say whether the design's plots
// held pure pixels, and the note's closed form for one pixel in a square plot;
// it could not say what size a given design had to be.
{
  const card = read('src/pixel-grid/steps/PlotSize.tsx');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const model = read('src/pixel-grid/plot-size.ts');
  // Once, where the plots are sized. It stood in step 2 as well, a second
  // copy of a ten-line table on a panel about the satellite.
  check('the plot-size card is shown beside the plot dimensions, and only there',
    !/PlotSizeCard/.test(read('src/pixel-grid/steps/GridStep.tsx')) && /<PlotSizeCard \{\.\.\.p\} \/>/.test(read('src/pixel-grid/steps/SimStep.tsx')));
  check('with one column per reading of the geolocation error',
    ['corrected', 'average', 'robust'].every(id => new RegExp(`\\b${id}: <>`).test(card)) && /imageCases\(d\.sigma, d\.geoErrM, d\.geoSigmaM\)/.test(card));
  check('what each reading is, the documentation says',
    !/\btip\b/.test(card) && ['<dt>Shift corrected</dt>', '<dt>Average image</dt>', '<dt>9 images in 10</dt>'].every(t => read('pixel-grid-docs.html').includes(t))
    && /co-registration/.test(read('pixel-grid-docs.html')) && /9 images out of 10/.test(read('pixel-grid-docs.html')));
  check('sized for the design\'s own plot, whatever the layout',
    ["pattern === 'block'", "pattern === 'imported'", "pattern === 'checker'"].every(t => card.includes(t)) && /b: Infinity/.test(card)
    && /importedPlotBoxes\(importedPlan, importedAngle\)/.test(card));
  check('at the sensor and threshold in force', /gsd: d\.res, sigma: c\.sigma, shift: c\.shift, threshold: d\.threshold \/ 100, angleDeg: d\.angle/.test(card));
  // A "worst case" column (2026-11-24) was added and removed the same day, on request.
  check('the card has no worst case column', !/worst<br \/>case|WORST_ROTATIONS/.test(card) && !read('pixel-grid-docs.html').includes('<dt>Worst case</dt>'));
  // On a known grid the trial is counted where it falls (2026-11-24).
  check('on a fixed grid, with the plots along the pixel rows, the sizes are at the best place and the trials counted plot by plot',
    /const known = source\.kind === 'catalog';/.test(card) && /pureScales\(plot, v, rows, shape \? 'best' : 'worst'\)/.test(card) && /seatedTrial\(centresOf\(shape, d\.a, d\.b\), plot, v\)/.test(card)
    && /shape: alongRows\(rotation\) \? \{ kind: 'blocks'/.test(card) && !/shape:/.test(card.slice(card.indexOf("if (pattern === 'imported')"), card.indexOf("if (pattern === 'checker')")))
    && /Their grid is fixed, so the sizes are those of a plot sitting at its best place on the grid, and Now counts each plot of the trial where it falls/.test(read('pixel-grid-docs.html')));
  // "this should be a button allowing to go back to the previous settings" (2026-11-24).
  check('after Use these the button undoes it, putting back the plots it replaced, kept in the shell and saved',
    // The angle too since Use these may turn the plots along the field (2026-11-25).
    /setMostUndo\(\{ from: \{ plotLength: bd\.plotLength, plotWidth: bd\.plotWidth, blocksPerRow: bd\.blocksPerRow, rotation \},/.test(card)
    && /const \{ rotation: back, \.\.\.plots \} = undo;\s*setBlockDesign\(dd => \(\{ \.\.\.dd, \.\.\.plots \}\)\);\s*if \(back !== undefined && back !== rotation\) setRotation\(back\);\s*setMostUndo\(null\);/.test(card)
    && /\{undo \? 'Undo' : there \? 'In use' : 'Use these'\}/.test(card) && /usePersistentState<MostUndo \| null>\('mostUndo', null,/.test(shell)
    && read('pixel-grid-docs.html').includes('<span class="f">Undo</span> then puts back the plots and the angle it had'));
  // "use the > or < symbol instead of under" (2026-11-24).
  check('a share too small to print reads < 0.1 %, not in words', /out < 0\.05 \? '< 0\.1 %'/.test(card) && !/'under /.test(card));
  check('it also says what the plots hold now, and how far the purest pixel is from pure',
    /fewestPure\(plot, v\)/.test(card) && /purestShare\(plot, v\)/.test(card) && /purest pixel, from outside/.test(card));
  check('a size can be given to the design, except for a trial read from a file',
    /onClick=\{\(\) => design\.apply!\(s\)\}/.test(card) && /setBlockDesign\(d => \(\{ \.\.\.d, plotLength: fieldSize\(a \* s\), plotWidth: fieldSize\(b \* s\) \}\)\)/.test(card));
  // Step unmounts a collapsed panel, and the card is shown in two of them.
  check('the count it is asked for lives in the shell, saved and validated',
    /usePersistentState\('wantPure', 16, v => Number\.isInteger\(v\)/.test(shell) && /wantPure, setWantPure, mostUndo, setMostUndo, suggest \}/.test(shell)
    // Its only state is what it measures: its own width (2026-11-24).
    && (card.match(/useState[<(]/g) || []).length === 1 && /const \[cardW, setCardW\] = useState\(0\);/.test(card)
    && /const \{ wantPure, setWantPure, mostUndo, setMostUndo \} = p;/.test(card));
  check('the numbers follow the inputs without holding up the field being typed in', /useDeferredValue\(inputs, null\)/.test(card));
  check('the model counts every side, and knows nothing of the engine',
    /between\(plot\.a, x, sigma\) \* between\(plot\.b, y, sigma\)/.test(model) && !/from '\.\/simulate'/.test(model));
  check('and its margin is a measured one', /const MARGIN = 1\.006;/.test(model) && /300\s+\* random designs|300\n \* random designs/.test(model));
}

// The pixel under the pointer says its purity. The map drew what each pixel was
// made of and nothing gave the figure itself.
{
  const layers = read('src/pixel-grid/map-layers.tsx');
  const map = read('src/pixel-grid/FieldMap.tsx');
  const engine = read('src/pixel-grid/simulate.ts');
  const hover = layers.slice(layers.indexOf('function PixelHover'), layers.indexOf('export { BASEMAPS'));
  check('the engine keeps the share it compares with the threshold',
    /cropMapPurity\[idx\] = totalCropWeight > 0 \? maxWeight \/ totalCropWeight : 0;/.test(engine)
    && /purity: agg\.cropMapPurity, dominant: agg\.cropMapMajority,/.test(engine));
  check('the map reads it for the pixel under the pointer, off the simulation that is drawn',
    /<PixelHover grid=\{renderGrid\} sim=\{sim\.sim\} layout=\{layout\} names=\{names\}/.test(map)
    && /\{sim\.sim && renderGrid && !drawMode && \(/.test(map));
  // One listener and two divisions, not a handler on each of tens of thousands of cells.
  check('with one listener on the map, the pixel found from the pointer\'s coordinates',
    /map\.on\('mousemove', move\)/.test(hover) && /Math\.floor\(\(E - e0\) \/ r\)/.test(hover) && /j \* nx \+ i/.test(hover)
    && !/onEachFeature|interactive: true/.test(hover));
  check('only for pixels of the field, and never on a sampled grid',
    /\(!mask \|\| mask\[at\]\)/.test(hover) && /!\(grid\.stride && grid\.stride > 1\)/.test(hover)
    && /mask=\{inField && inField\.grid === renderGrid \? inField\.mask : null\}/.test(map));
  // A state change per mouse move would re-render the map tree and rule the grid again.
  check('the readout is moved by its transform, in the map\'s own container',
    /el\.style\.transform = `translate\(/.test(hover) && /createPortal\(/.test(hover) && /map\.getContainer\(\)/.test(hover));
  // One namer for the readout and for the lines of the Signal of a pixel card.
  const namer = read('src/pixel-grid/signal-sources.ts');
  check('it names what the pixel is mostly made of, and the verdict',
    /'outside the trial'/.test(namer) && /'bare soil'/.test(namer) && /`, plot \$\{d \+ 1\}`/.test(namer) && /pure \? 'pure' : 'mixed'/.test(hover)
    && /const nameOf = useMemo\(\(\) => coverNamer\(layout, names\), \[layout, names\]\);/.test(hover)
    && /what = v === OFF_TRIAL\.id \? nameOf\(OFF_TRIAL\.id\) : nameOf\(d\);/.test(hover));
  check('a purity a hair under the threshold is cut, not rounded up to it', /Math\.floor\(p \* 1000\) \/ 10/.test(layers));
  check('the hovered pixel is outlined above the overlay, in the selection pane',
    map.indexOf('<PixelHover') > map.indexOf('<Pane name="selection"')
    && map.indexOf('<PixelHover') < map.indexOf('</Pane>', map.indexOf('<Pane name="selection"')));
  // Leaflet's own mouseout does not fire when the pointer leaves the window.
  check('and the readout goes when the pointer leaves the map, the window included',
    /box\.addEventListener\('mouseleave', out\)/.test(hover) && /box\.removeEventListener\('mouseleave', out\)/.test(hover));
}

// A switch on the map picks the pure pixels out. The overlay coloured every
// pixel by what it was made of, and which ones were pure had to be guessed
// from how saturated a square looked.
{
  const map = read('src/pixel-grid/FieldMap.tsx');
  const hook = read('src/pixel-grid/use-simulation.ts');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  check('the map has a Pure pixels switch, saved like the others',
    /\{ label: 'Pure pixels', on: showPure, flip: \(\) => setShowPure\(v => !v\), off: !build,/.test(map) && /usePersistentState\('showPure', false, isBool\)/.test(shell)
    && /showPure=\{showPure\} setShowPure=\{setShowPure\}/.test(shell));
  // The simulation is on the map in every step since its own switch went (2026-11-22): nothing to turn on first.
  check('the simulation it outlines is always there: no switch to turn on first',
    /title: 'Outline the pure pixels and dim the others' \}/.test(map) && !/Turn the simulation on/.test(map) && !/simOn/.test(map)
    && /useSimulation\(\{ aoi, gridApi, exp, simOn: true, showPure, fieldOrigin \}\)/.test(shell) && !/showSim/.test(shell));
  // One verdict for the whole page: the count, the ladder, the export and the map.
  check('the pixels it picks are the engine\'s own pure-for-a-crop verdict',
    /const pure = sim\.mixed\[k\] > MAX_COVER \? 0 : pureHeld && !pureHeld\[k\] \? 1 : 2;/.test(hook) && /if \(!showPure \|\| !sim \|\| !renderGrid\) return null;/.test(hook));
  check('only the field\'s pixels, by the mask everything else uses',
    /const pureGeojson = useMemo\(\(\) => \{[\s\S]{0,200}inField && inField\.grid === renderGrid \? inField\.mask : null/.test(hook));
  check('pure pixels are outlined and the others dimmed, never recoloured',
    /f\?\.properties\?\.pure === 2\s*\? \{ color: '#ffffff', weight: 1\.6, opacity: 0\.95, fill: false, interactive: false \}/.test(map)
    && /: \{ stroke: false, fillColor: '#000000', fillOpacity: 0\.6, interactive: false \}/.test(map));
  // react-leaflet repaints a GeoJSON only when its key moves.
  check('the layer is repainted with the overlay, in a pane between it and the selection',
    /key=\{`\$\{geoKey\}-pure-\$\{pureHeld \? geoErrM : 'nominal'\}`\}/.test(map) && /<Pane name="pure" style=\{\{ zIndex: 440 \}\}>/.test(map)
    && map.indexOf('<Pane name="pure"') < map.indexOf('<Pane name="selection"'));
  check('and the legend says what the outline means', /pure pixel, the others dimmed/.test(map));
  // Six buttons stood in a column over the map's corner, on a map 340 px wide.
  // "PSF blur and simulation are duplicates of real field and the sigmas", then "remove the 2 things" (2026-11-22):
  // the sigma rings draw the blur with the geolocation error, and Real field is the way to see the trial as planted.
  check('the basemap and the five switches open from one Layers button, with no PSF blur and no Simulation among them',
    ['Real field', 'In field only', 'σ PSF, geo, eff', 'Signal of a pixel', 'Pure pixels'].every(l => map.includes(`{ label: '${l}', on: `))
    && (map.match(/\{ label: '[^']+', on: /g) || []).length === 5 && !/PSF blur|label: 'Simulation'/.test(map) && !/PsfOverlay/.test(map) && !/function PsfOverlay/.test(read('src/pixel-grid/map-layers.tsx')) && !/showPsf/.test(shell)
    && /\(Object\.keys\(BASEMAPS\) as BasemapKey\[\]\)\.map\(key => \(\s*<button key=\{key\} type="button" onClick=\{\(\) => setBasemap\(key\)\}/.test(map)
    && (map.match(/absolute right-3 top-/g) || []).length === 1);
  check('each switch keeps the rule it had as a button, and says why when it cannot act',
    /off: !build \|\| !fieldGeojson \|\| simTrimmed,/.test(map) && /off: !build \|\| psfSigmaM <= 0,/.test(map)
    && /role="switch" aria-checked=\{sw\.on\} disabled=\{sw\.off\} title=\{sw\.title\} onClick=\{sw\.flip\}/.test(map));
  check('the panel closes on a click anywhere else, and on Escape',
    /if \(!layersBox\.current\?\.contains\(e\.target as Node\)\) setLayersOpen\(false\);/.test(map) && /if \(e\.key === 'Escape'\) setLayersOpen\(false\);/.test(map));
  check('the legend is folded behind its own button, and a refresh remembers it',
    /usePersistentState\('showLegend', false, isBool\)/.test(map) && /\{simGeojson && !showLegend && \(/.test(map) && /onClick=\{\(\) => setShowLegend\(false\)\}/.test(map));
}

// The switch also tells apart the pure pixels that stay pure within the CE90.
// "Pure within CE90" was a percentage on a ladder panel and a column of the
// export; nothing showed WHICH pixels it was.
{
  const map = read('src/pixel-grid/FieldMap.tsx');
  const hook = read('src/pixel-grid/use-simulation.ts');
  const verdicts = read('src/pixel-grid/pixel-verdicts.ts');
  const layers = read('src/pixel-grid/map-layers.tsx');
  check('a pure pixel that does not hold within the CE90 is drawn apart: half the veil, a broken outline',
    /\? \{ color: '#ffffff', weight: 1, opacity: 0\.7, dashArray: '3 3', fill: false, interactive: false \}\s*: \{ stroke: false, fillColor: '#000000', fillOpacity: 0\.3, interactive: false \}\)/.test(map));
  // One set for the page: the export's PURE_CE90 column and the map.
  check('by the same placements and the same rule as the export\'s PURE_CE90 column',
    /const \{ lands, hopeless \} = landings\(layout, ce90M\);/.test(verdicts)
    && /heldMask\(nominal, lands\.length, \(s, need\) => shiftedVerdict\(grid, origin, layout, sensor, lands\[s\], need\)\)/.test(verdicts)
    && /const \{ lands: shifts, hopeless \} = landings\(layout, geoErrM\);/.test(hook) && /const hold = holdTracker\(sim\.mixed\);/.test(hook)
    && /hold\.take\(shiftedVerdict\(renderGrid, origin, layout, sensor, shifts\[done\+\+\], hold\.alive\)\);/.test(hook)
    && /setHeld\(\{ sim, ce90: geoErrM, mask: hold\.alive \}\)/.test(hook));
  // Eight more simulations of the field: inside the render they held the page.
  check('worked out after the click, one placement per tick, and only while the switch is on',
    /if \(!showPure \|\| !sim \|\| !renderGrid \|\| !origin \|\| !\(geoErrM > 0\)\) \{ setHeld\(null\); setHeldBusy\(false\); return; \}/.test(hook)
    && /timer = window\.setTimeout\(next, 0\);/.test(hook) && /return \(\) => \{ stopped = true; clearTimeout\(timer\); \};/.test(hook));
  // Changing the CE90 repainted the map at once with the previous set, under a
  // key the right set then arrived with: 6 m in the legend, the pixels of 2.15 m.
  check('a run that is overtaken writes nothing, and a mask is only read for its own simulation and CE90',
    /if \(stopped\) return;/.test(hook) && /const pureHeld = held && held\.sim === sim && held\.ce90 === geoErrM \? held\.mask : null;/.test(hook));
  check('the legend names both levels and the CE90 they are for, and says when it is still being worked out',
    /pure within CE90 \(\{geoErrM\} m\)/.test(map) && /pure, not within CE90/.test(map) && /\{heldBusy && <span className="text-slate-500">· CE90…<\/span>\}/.test(map));
  check('the readout says it too, for a pixel that is pure',
    /held=\{showPure \? pureHeld : null\}/.test(map)
    && /v <= MAX_COVER\) holds = held\[k\] \? 'stays pure within the CE90' : 'not pure within the CE90';/.test(layers));
}

// Each step opens on what it is for. The panels had grown by addition: a blur
// table and a plot-size table on the satellite's panel, crop editors and a chart
// between a design and its verdict, five selects between a chart and its ladder.
{
  const gridStep = read('src/pixel-grid/steps/GridStep.tsx');
  const simStep2 = read('src/pixel-grid/steps/SimStep.tsx');
  const visual = read('src/pixel-grid/PcaSimVisual.tsx');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const body = gridStep.slice(gridStep.indexOf('function GridStepBody'));
  check('step 2 opens on the satellite, the pixel count and the file',
    body.indexOf('<SensorPick {...p} />') > 0 && body.indexOf('<SensorPick {...p} />') < body.indexOf('Download shapefile (.zip)')
    && body.indexOf('Download shapefile (.zip)') < body.indexOf('Blur and geolocation')
    && /export function SensorPick\(p: StepProps\)[\s\S]*<select value=\{sourceId\} onChange=\{e => setSourceId\(e\.target\.value\)\}/.test(gridStep));
  check('its blur and geolocation are folded, with the two figures that set them on the fold',
    /label=\{`Blur and geolocation · \$\{psfSigmaM > 0 \? `FWHM \$\{fwhmTxt\} m` : 'no blur'\} · CE90 \$\{geoErrM\} m`\}/.test(body)
    && /open=\{blurOpen\} onToggle=\{\(\) => setBlurOpen\(v => !v\)\}/.test(body)
    && body.indexOf('Blur and geolocation') < body.indexOf('<VarianceSources'));
  // Step unmounts a collapsed panel, so the fold's state is the shell's.
  check('and the fold is remembered', /usePersistentState\('blurOpen', false, isBool\)/.test(shell) && /blurOpen, setBlurOpen,/.test(shell));
  check('step 3 folds the crops and their season for every layout, as it did for an imported trial',
    /\(pattern !== 'imported' \|\| varieties\.length > 0\) && \(\s*<Disclosure/.test(simStep2)
    && simStep2.indexOf('Growth curves ·') < simStep2.indexOf('<SpeciesList') && simStep2.indexOf('<SpeciesList') < simStep2.indexOf('NDVI season')
    // The noise is set with the curves since its fold went (2026-11-24): between the crops and their season.
    && simStep2.indexOf('<SpeciesList') < simStep2.indexOf('>Noise</span>') && simStep2.indexOf('>Noise</span>') < simStep2.indexOf('NDVI season')
    && (simStep2.match(/<SpeciesList/g) || []).length === 1);
  check('so the plot-size card follows the design directly', simStep2.indexOf('<PlotSizeCard') < simStep2.indexOf('Growth curves ·'));
  check('step 4 folds the chart\'s five selects, naming what is drawn on the fold',
    /label=\{`Chart settings · \$\{DR_METHODS\.find\(m => m\.id === method\)\?\.label \?\? method\} · \$\{ax\(cx\)\} × \$\{ax\(cy\)\}`\}/.test(visual)
    && /usePersistentState\('pcaControlsOpen', false, isBool\)/.test(visual));
  check('the way back to the other app is in the header once, not at the foot of the panel as well',
    (shell.match(/Polygon Time-Series PCA/g) || []).length <= 1 && /Back to the Polygon Time-Series PCA app/.test(shell));
}

// Step 4 read at the width it is used at. In a 320 px panel the chart was
// pinned over the ladder, the ladder was eighteen small plots under wrapped
// captions, and comparing two sizes meant scrolling between them.
{
  const pcaStep = read('src/pixel-grid/steps/PcaStep.tsx');
  const visual = read('src/pixel-grid/PcaSimVisual.tsx');
  const table = read('src/pixel-grid/ResTable.tsx');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  check('the resolution ladder is a table by default, the small plots one click away',
    /usePersistentState<'table' \| 'charts'>\('ladderView', 'table', oneOf\('table', 'charts'\)\)/.test(shell)
    && /ladderView === 'table' \? \(\s*<ResTable steps=\{sweep\} pairWith=\{sweepAligned\}/.test(pcaStep)
    && /\(\['table', 'charts'\] as const\)\.map\(v => \(\s*<button key=\{v\} type="button" onClick=\{\(\) => setLadderView\(v\)\}/.test(pcaStep)
    && (pcaStep.match(/<PcaSweep /g) || []).length === 2);
  check('a row puts its satellite on the map, and in a comparison each placement its own',
    /onPick=\{sweepAligned \? pickOwn : pickSat\} onPickPair=\{pickAligned\}/.test(pcaStep)
    && /onClick=\{\(\) => onPick\?\.\(s\.id\)\}/.test(table) && /onClick=\{\(\) => pick\?\.\(s\.id\)\}/.test(table));
  check('the row on the map is marked, and in a comparison the placement that is on it',
    /const on = isActive\(s\.id\) && shown === which;/.test(table) && /shown=\{onMap\}/.test(pcaStep));
  check('a rung still being worked out shows that, never another rung\'s figure',
    /s\.current \|\| s\.resolvingPct === undefined \? <span className="text-neutral-600">…<\/span>/.test(table)
    && /s\.current \|\| s\.geoRobust === undefined \? <span className="text-neutral-600">…<\/span>/.test(table));
  // A class name put together at run time is one Tailwind never generates.
  check('the table\'s columns are set as a style, not as a class built at run time',
    (table.match(/gridTemplateColumns:/g) || []).length === 2 && !/grid-cols-\[[^\]]*\$\{/.test(table));
  check('the chart is not pinned over what follows it', !/sticky top-0/.test(visual));
  check('its tabs have their row to themselves, the count and the lasso one line under the chart',
    /className=\{`flex-1 px-1 py-1 text-center capitalize/.test(visual)
    && visual.indexOf('<PcaScatterCanvas') < visual.indexOf("{lassoOn ? '✓ Lasso' : 'Lasso'}")
    && visual.indexOf("{lassoOn ? '✓ Lasso' : 'Lasso'}") < visual.indexOf('One entry per species'));
  check('the comparison is one sentence of verdict under the table', /text-\[13px\] leading-snug text-neutral-500/.test(pcaStep) && !/Pure crop at \{comparison\.lead\.res\}/.test(pcaStep));
}

// The three sigmas of the blur budget, drawn to scale on the map. They were
// three rows of a table in step 2; how large each is beside a pixel and a plot
// is a picture.
{
  const map = read('src/pixel-grid/FieldMap.tsx');
  const layers = read('src/pixel-grid/map-layers.tsx');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const rings = layers.slice(layers.indexOf('function SigmaRings'), layers.indexOf('function SignalDots'));
  check('Layers has a switch for the three sigmas, saved like the others',
    /\{ label: 'σ PSF, geo, eff', on: showSigmas, flip: \(\) => setShowSigmas\(v => !v\), off: !build \|\| psfSigmaM <= 0,/.test(map)
    && /usePersistentState\('showSigmas', false, isBool\)/.test(shell) && /showSigmas=\{showSigmas\} setShowSigmas=\{setShowSigmas\}/.test(shell));
  check('each is a ring of one sigma around the same pixel, from the budget\'s own figures',
    /<SigmaRings center=\{psfCenter\} psfXM=\{psfSigmaXM\} psfYM=\{psfSigmaYM\} geoM=\{geoSigmaM\}/.test(map)
    && /ring\(psfXM, psfYM\)/.test(rings) && /ring\(geoM, geoM\)/.test(rings) && /ring\(effXM, effYM\)/.test(rings));
  check('the combined one is the quadrature sum, per axis', /const effXM = Math\.hypot\(psfXM, geoM\), effYM = Math\.hypot\(psfYM, geoM\);/.test(rings));
  // A name on each ring sat on the other two whenever the rings were closer than a label is wide.
  check('one label beside the rings names each sigma in its ring\'s colour, with its value in metres',
    /row\(text\.psf, 'PSF', m\(psfXM, psfYM\)\)/.test(rings) && /row\(text\.geo, 'geo', `\$\{geoM\.toFixed\(2\)\} m`\)/.test(rings)
    && /row\(text\.eff, 'eff', geoM > 0 \? m\(effXM, effYM\) : '= PSF'\)/.test(rings)
    && (rings.match(/<LTooltip /g) || []).length === 1 && /<LTooltip permanent direction="left"/.test(rings));
  check('with no geolocation error there is one ring, and it says the two are the same',
    /\{geoM > 0 && <Polygon positions=\{ring\(geoM, geoM\)\}/.test(rings) && /geoM > 0 \? row\(text\.geo, 'geo'/.test(rings));
  // Leaflet thins a path as it gets small on screen: a ring a few pixels across came out an octagon.
  check('the rings are drawn as traced, never thinned to a polygon, every one of the five',
    (rings.match(/smoothFactor=\{0\}/g) || []).length === 5 && (rings.match(/<Polygon /g) || []).length === 5);
  // The Pure pixels veil is at 440: under it the rings were dimmed with the pixels.
  check('they are drawn above the overlay, the pure-pixel veil and the selection',
    /<Pane name="sigmas" style=\{\{ zIndex: 470 \}\}>/.test(map));
}

// The blur overlays go to the pixel that is clicked. They sat on the pixel
// nearest the middle of the field, which is rarely the one being looked at.
{
  const map = read('src/pixel-grid/FieldMap.tsx');
  const layers = read('src/pixel-grid/map-layers.tsx');
  const gridHook = read('src/pixel-grid/use-grid.ts');
  check('a click on the map is picked up only while an overlay that sits on one pixel is on, and never while drawing',
    /const blurOn = showSigmas && !!build && psfSigmaM > 0;/.test(map)
    && /const pickOn = blurOn \|\| srcOn;/.test(map)
    && /\{pickOn && !drawMode && <PixelPicker onPick=\{pickPixel\} \/>\}/.test(map)
    && /useMapEvents\(\{ click: e => onPick\(\[e\.latlng\.lat, e\.latlng\.lng\]\) \}\)/.test(layers));
  check('the rings and the dots follow it, because they share the one centre',
    /<SigmaRings center=\{psfCenter\}/.test(map) && /pixelIndexAt\(renderGrid, psfCenter\[0\], psfCenter\[1\]\)/.test(map)
    && /const picked = pickedPoint && pixelCentreAt\(pickedPoint\[1\], pickedPoint\[0\], build\.epsg, build\.utmBounds, build\.res\);\s*if \(picked\) return picked;/.test(gridHook));
  // A centre remembered from one lattice sits between two pixels of another.
  check('what is kept is the point clicked, read again against the grid in force',
    /const \[pickedPoint, pickPixel\] = useState<\[number, number\] \| null>\(null\);/.test(gridHook)
    && /\}, \[aoi, build\?\.utmBounds, build\?\.epsg, build\?\.res, pickedPoint\]\);/.test(gridHook));
  check('with every such overlay off the pick is forgotten, so the next one starts from the middle of the field',
    /useEffect\(\(\) => \{ if \(!pickOn\) pickPixel\(null\); \}, \[pickOn, pickPixel\]\);/.test(map));
  check('the pointer says a pixel can be picked, and the switches say what a click does',
    /box\.style\.cursor = 'crosshair';/.test(layers) && /return \(\) => \{ box\.style\.cursor = was; \};/.test(layers)
    && (map.match(/click a pixel to move (it|them) there/g) || []).length === 2);
}

// Where a pixel's purity comes from, as a picture. The circle that holds 90 %
// of a pixel's signal was read as the whole signal, so a circle that stuck out
// of its plot looked like it contradicted a purity of 90 %: the tenth beyond
// the circle is thin, spread wide, and on a pixel near a border much of it is
// still on its own plot. The dots give every part of the signal the same
// weight, in the colour of what it lands on, and a card lists the shares.
{
  const map = read('src/pixel-grid/FieldMap.tsx');
  const layers = read('src/pixel-grid/map-layers.tsx');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const engine = read('src/pixel-grid/simulate.ts');
  const src = read('src/pixel-grid/signal-sources.ts');
  const dots = layers.slice(layers.indexOf('function SignalDots'), layers.indexOf('function PixelPicker'));
  const card = map.slice(map.indexOf('function SourcesCard'), map.indexOf('export function FieldMap'));
  check('Layers has a switch for it, saved like the others, that needs the simulation it explains',
    /\{ label: 'Signal of a pixel', on: showSources, flip: \(\) => setShowSources\(v => !v\), off: !build,/.test(map)
    && /usePersistentState\('showSources', false, isBool\)/.test(shell) && /showSources=\{showSources\} setShowSources=\{setShowSources\}/.test(shell)
    && /const srcOn = showSources && !!renderGrid && !!patternOrigin && !\(renderGrid\.stride && renderGrid\.stride > 1\);/.test(map));
  // A second way of working the shares out would sooner or later print another figure than the pointer's.
  check('the shares are the engine\'s own, for the pixel the other overlays sit on',
    /pixelSources\(renderGrid, origin, layout, sensor, at\.i, at\.j, SOURCE_DOTS\)/.test(map)
    && /const at = pixelIndexAt\(renderGrid, psfCenter\[0\], psfCenter\[1\]\);/.test(map)
    && /export function pixelSources\(/.test(engine) && /importedPixelCovers\(imported, wE, wN, wx, wy, res\)/.test(engine)
    && /buildCropMap\(wE, wN, wy \* g, cols, res \/ g, patternOrigin\[0\], patternOrigin\[1\], layout\)/.test(engine));
  // What a dot is worth, the first line and the mark are said on the documentation page: the card is figures only.
  check('a thousand dots, so that one dot is a tenth of a percent, and the documentation says so',
    /export const SOURCE_DOTS = 1000;/.test(src) && !/One dot is/.test(card) && /Where one pixel's signal comes from, as 1000 dots, one for 0\.1 % of it\./.test(read('pixel-grid-docs.html')));
  check('the dots are canvas markers added by hand, never one React element each',
    /L\.circleMarker\(\[lat, lng\], \{ \.\.\.first, pane, fillColor: colorOf\[sources\.dotCover\[m\]\], fillOpacity: 1, interactive: false \}\)\.addTo\(group\)/.test(dots)
    && !/<CircleMarker/.test(dots) && /return \(\) => \{ map\.off\('zoomend', resize\); group\.remove\(\); \};/.test(dots));
  check('their size follows the zoom, from the ground between two dots where they are densest',
    /0\.36 \* sources\.spacingM \* pxPerM/.test(dots) && /map\.on\('zoomend', resize\)/.test(dots));
  check('they sit over the overlay and the haze, under the rings, and not while a field is drawn',
    /<Pane name="sources" style=\{\{ zIndex: 465 \}\}>/.test(map) && /\{signal && !drawMode && \(\s*<SignalDots /.test(map)
    && /\{signal && !drawMode && \(\(\) => \{/.test(map) && /<SourcesCard rows=\{signal\.rows\} threshold=\{threshold\} low=\{!!at && at\.x < 330 && at\.y < 250\} \/>/.test(map));
  check('the cover the purity is counted on is one colour whatever it is, and no dot is a crop colour',
    /const color = q === 0 \? SOURCE_COLORS\.own/.test(src) && /id === BARE\.id \? SOURCE_COLORS\.bare/.test(src) && /id === OFF_TRIAL\.id \? SOURCE_COLORS\.off/.test(src)
    && !/CROP_COLORS/.test(src));
  // 90.39 % under the pointer and 90.4 % on the card would be two purities for one pixel.
  check('the first line is the purity, cut as the figure under the pointer is',
    /q === 0 \? purityText\(Math\.fround\(r\.share\)\) : shareText\(r\.share\)/.test(card) && !/The first line is the purity/.test(card)
    && /The first is the pixel's purity, with a mark at the threshold\./.test(read('pixel-grid-docs.html')));
  check('the bar carries a mark at the threshold, so pure or not is read off it',
    /style=\{\{ left: `\$\{threshold\}%` \}\}/.test(card));
  // Fixed in a corner, the card sat on the dots of any pixel picked there.
  check('the card lets the pointer through, and leaves its corner when the pixel is in it',
    /<div className=\{`pointer-events-none absolute z-\[1000\] /.test(card) && /\$\{low \? 'bottom-8 right-2' : 'left-14 top-3'\}/.test(card)
    && /mapRef\.current\.latLngToContainerPoint\(psfCenter\)/.test(map));
  check('past six covers the smallest are one line, and their dots take its colour',
    /const alone = covers\.length > maxRows \? Math\.max\(1, maxRows - 1\) : covers\.length;/.test(src)
    && /const colorOf: string\[\] = new Array\(256\)\.fill\(SOURCE_COLORS\.rest\);/.test(src));
}

// Broken rings with the three sigmas: where 90 % of the signal comes from.
// One sigma holds 39 % of a round spot, so the solid rings alone read as a much
// tighter footprint than a pixel has. Each is a plain Gaussian's own 90 %
// distance, 2.146 of its sigma, so that it is checked by hand: one WITHOUT the
// CE90 (sigma_PSF, what the sensor receives pointing at the pixel's centre, and
// what the purity goes with) and one WITH it (sigma_eff, over many images).
{
  const map = read('src/pixel-grid/FieldMap.tsx');
  const layers = read('src/pixel-grid/map-layers.tsx');
  const rings = layers.slice(layers.indexOf('function SigmaRings'), layers.indexOf('function SignalDots'));
  check('the 90 % ring without the CE90 is the Gaussian\'s: sqrt(2 ln 10) sigma_PSF on each axis',
    /const K90 = Math\.sqrt\(-2 \* Math\.log\(0\.1\)\);\s*const r90X = K90 \* psfXM, r90Y = K90 \* psfYM;/.test(rings));
  check('the one with the CE90 is the same of sigma_eff',
    /const e90X = K90 \* Math\.hypot\(psfXM, geoM\), e90Y = K90 \* Math\.hypot\(psfYM, geoM\);/.test(rings));
  check('the pixel footprint is in neither', !/signalRadius/.test(layers) && !/pixelM/.test(rings) && !/pixelM=/.test(map));
  check('both are drawn broken so that neither is read as a sigma, the one with the CE90 in the colour of sigma_eff',
    /<Polygon positions=\{ring\(r90X, r90Y\)\} smoothFactor=\{0\}\s*pathOptions=\{\{ color: light \? '#0f172a' : '#f8fafc', weight: 2, dashArray: '7 6'/.test(rings)
    && /\{geoM > 0 && <Polygon positions=\{ring\(e90X, e90Y\)\} smoothFactor=\{0\}\s*pathOptions=\{\{ color: line\.eff, weight: 2, dashArray: '7 6'/.test(rings));
  check('each is named in the label, with or without the CE90, and its radius in metres',
    /90 % of signal\{geoM > 0 \? ', without CE90:' : ' within'\} \{m\(r90X, r90Y\)\}/.test(rings)
    && /\{geoM > 0 \? <div style=\{\{ color: text\.eff \}\}>90 % of signal, with CE90: \{m\(e90X, e90Y\)\}<\/div> : null\}/.test(rings));
  // The label hung off the sigma_eff ring, which the wider rings now cross.
  check('the label hangs off the outermost ring', /<CircleMarker center=\{at\(-e90X, 0\)\}/.test(rings));
}

// The angle a design had before the aligned placement was adopted from the
// ladder. It was kept in memory only while the turn itself was saved, so a
// refresh brought back a trial turned to the pixel rows with one ladder, "vs
// aligned" greyed out, and nothing left of the angle it had been turned from.
{
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const pca = read('src/pixel-grid/steps/PcaStep.tsx');
  check('the angle a design was turned from is saved, with the kind of design it was and the angle it was turned to',
    /usePersistentState<\{ deg: number; imported: boolean; to\?: number \} \| null>\('compareFrom', null,/.test(shell)
    && !/const \[compareFrom, setCompareFrom\] = useState/.test(shell));
  check('it counts only while that kind of design still sits at that angle, read from the angle on screen',
    /const angleShown = importedNow \? \(pendingAngle \?\? exp\.importedAngle\) : exp\.rotation;/.test(shell)
    && /const compareFrom = turnedFrom && sameAngle\(angleShown, turnedFrom\.to\) && !sameAngle\(turnedFrom\.deg, turnedFrom\.to\) \? turnedFrom\.deg : null;/.test(shell)
    // A quarter turn is the same placement for an imported trial, not for a generated one (its blocks stack the other way).
    && /const sameAngle = \(p: number, q: number\) => \(importedNow \? alignedWithin\(p - q, 0\.05\)/.test(shell));
  // The file's own angle needs no remembering: a trial aligned before the angle was kept still has one.
  check('an imported trial found along the pixel rows is compared with the file\'s angle when nothing was remembered',
    /const fileFrom = importedNow && exp\.importedTurn !== 0 \? \{ deg: exp\.importedFileAngle, to: 0 \} : null;/.test(shell)
    && /const turnedFrom = adopted && adopted\.imported === importedNow \? \{ deg: adopted\.deg, to: adopted\.to \?\? 0 \} : fileFrom;/.test(shell));
  // Four places: a file read, a file removed, and a trial or strips built by "Suggest a design".
  check('another trial, or none, forgets it: it was the angle of the one before',
    (shell.match(/setAdopted\(null\);/g) || []).length === 4
    && /const setAngleByHand = \(deg: number\) => \{ setCompareFrom\(null\); importApi\.setAngle\(deg\); \};/.test(shell));
  check('the step that turns the trial also offers the way back to the file\'s angle',
    /const turned = imported && importedTurn !== 0;/.test(pca)
    && /\{turned && \(\s*<button type="button" onClick=\{\(\) => p\.setAngleByHand\(importedFileAngle\)\}/.test(pca) && /as in file/.test(pca));
}

// An imported trial is compared with its BEST placement, not with itself
// along the pixel rows. Lying along them is one placement among others: a
// real trial of 14.2 by 15.5 m plots on 2 m pixels keeps 627 pure pixels
// along the rows, 648 as drawn and 698 at 45 degrees.
{
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const pca = read('src/pixel-grid/steps/PcaStep.tsx');
  const sim = read('src/pixel-grid/steps/SimStep.tsx');
  const hook = read('src/pixel-grid/use-simulation.ts');
  const rung = read('src/pixel-grid/ladder-step.ts');
  const turn = read('src/pixel-grid/imported-rotate.ts');
  const table = read('src/pixel-grid/ResTable.tsx');
  check('the right-hand ladder of an imported trial is the best placement at each size, found by the search',
    /if \(!asDrawn && importedBasePlan\) \{/.test(rung) && /const best = search\.found!;/.test(rung)
    && /placement = \{ turn: best\.turn, shift: best\.shift, angle: best\.angle, searched: best\.searched \};/.test(rung));
  // With a geolocation error the page judges a placement on the pixels that hold within the CE90.
  check('searched on the figure the ladder leads with: the CE90 of that size, when one is set',
/placementSearch\(pE \|\| pN \? shiftImportedPlan\(ctx\.importedBasePlan, -pE, -pN\) : ctx\.importedBasePlan, rung\.res, \{ sigmaX: rung\.sigmaX, sigmaY: rung\.sigmaY, mixThreshold: ctx\.threshold \/ 100, anyPosition: rung\.anyPosition \},\s*placedCe90\(ctx, rung\.id, rung\.res\)\)/.test(rung)
    // Unless the reader places for pure pixels: the search is then given no error to hold against.
    && /\(ctx\.placeFor === 'pure' \? 0 : Math\.round\(\(ctx\.pageGeo \? sourceCe90\(id, res, ctx\.pageGeo\) : rungCe90\(ctx, id, res\)\) \* 100\) \/ 100\);/.test(rung)
    && /lands\.length\s*\? heldPixels\(plan, r, sensor, ce90\)/.test(turn));
  check('the engine has the last word, and the trial as drawn is always one of the placements it is asked about',
/const asked: \{ turn: number; shift: \[number, number\] \}\[\] = \[\{ turn: 0, shift: drawn \? drawn\.shift : \[0, 0\] \}\];/.test(turn)
    // On a lattice that falls anywhere, the trial as drawn at its own worst position.
    && /const drawn = sensor\.anyPosition \? scan\(angleOf\(0\), Math\.max\(n, mesh\)\) : null;/.test(turn)
    && /const pure = score\(plan\);\s*if \(!won \|\| pure > won\.pure\)/.test(turn));
  // The whole search is seconds at the finest sizes: never in one piece.
  check('the sweep runs the search a slice per task, and the rung only reads its answer',
    /if \(search && !search\.step\(\)\) \{ i--; worked = true; continue; \}/.test(hook) && /function\* searchSteps\(/.test(turn));
  check('it is offered at any angle, the pixel rows\' included',
    /const wantAligned = compareAligned && \(isImported \? !!importedBasePlan : true\);/.test(hook)
    && !/disabled=\{aligned\}/.test(pca) && !/disabled=\{aligned\}/.test(sim) && /vs best/.test(pca) && /vs best/.test(sim));
  // Searching again on the click could land somewhere the rung never measured.
  check('a click on a rung puts the trial exactly where that rung measured it, with nothing searched again',
    /const place = sweepAligned\?\.find\(s => s\.id === id\)\?\.placement;/.test(pca)
    && /p\.setCompareFrom\(angle, place\.angle\);\s*p\.importApi\.setPlacement\(place\.turn, place\.shift\);/.test(pca)
    && /setPlacement: \(turn: number, shift: \[number, number\]\) => \{/.test(shell)
    && /const plan = shiftImportedPlan\(rotateImportedPlan\(base, turn\), shift\[0\], shift\[1\]\);/.test(shell));
  // A best placement is per size: a trial placed for 2 m and shown on 1 m is on neither ladder.
  check('the ladder marks the placement on the map only when it is one of its own',
    /const onMap: 0 \| 1 \| null = p\.compareFrom === null \? 0/.test(pca) && /placed\(sweepAligned\?\.find\(s => s\.id === sourceId\)\) \? 1 : null;/.test(pca)
    && /shown\?: 0 \| 1 \| null;/.test(table));
  // 2026-11-25: a block trial drawn at -78.6 degrees was compared with itself at 0, turned 78.6 out of the
  // field it lay along, and the column read worse throughout. Now the smallest turn onto the rows, and a
  // turned trial that does not fit the field says so.
  // A generated trial is compared with its BEST placement since 2026-11-25 ("i put an angle at random so the
  // best placement col should at least be as good"): the angle drawn, the pixel rows both ways and the field's
  // two directions, where the trial fits, the one counting the most kept per satellite, the angle drawn first.
  check('a generated trial\'s best placement tries the angle drawn first, then the axes and the field\'s directions, where it fits',
    /const tries = isImported \? \[0\] : bestAngles\(angle\);/.test(read('src/pixel-grid/use-simulation.ts'))
    && /const out = \[drawn\];\s*for \(const a of raw\) if \(!out\.some\(b => same\(a, b\)\) && fits\(a\)\) out\.push\(a\);/.test(read('src/pixel-grid/use-simulation.ts'))
    && /fits = a => trialFitsField\(fieldRing, aoi, epsg, plan\.totalU, plan\.totalV, a, 0\);/.test(read('src/pixel-grid/use-simulation.ts')));
  check('and keeps, per satellite, what counts the most of what the trial is placed for, a tie to the angle drawn',
    /if \(a1 > b1 \|\| \(a1 === b1 && a2 > b2\)\) w = q;/.test(read('src/pixel-grid/use-simulation.ts'))
    && /return forHeld && s\.geoRobustPure !== undefined \? \[held, pure\] : \[pure, held\];/.test(read('src/pixel-grid/use-simulation.ts')));
  check('the column is called best placement for every trial, and a click puts the trial at that satellite\'s angle',
    /pairLabels=\{\[`\$\{angleLabel\}° as drawn`, 'best placement'\]\}/.test(pca) && /p\.setCompareFrom\(angle, best\.angle\);\s*setRotation\(best\.angle\);/.test(pca)
    && !/vs aligned/.test(pca) && !/vs aligned/.test(read('src/pixel-grid/steps/SimStep.tsx')) && !/vs aligned/.test(read('pixel-grid-docs.html')));
  check('each rung says at which angle its placement is, and whether one was searched for at all',
    /const anyPlace = pairWith\.some\(s => s\.placement\);/.test(table) && /place\.searched \? deg\(Math\.round\(place\.angle \* 10\) \/ 10\) : '·'/.test(table));
}

// The ladder's rows are satellites. They were nine pixel sizes, all under the
// blur of whichever sensor was selected: a 3 m row was PlanetScope's pixel
// under Sentinel-2's optics, or the reverse, which nobody can task.
{
  const sensors = read('src/pixel-grid/sensors.ts');
  const hook = read('src/pixel-grid/use-simulation.ts');
  const pca = read('src/pixel-grid/steps/PcaStep.tsx');
  const table = read('src/pixel-grid/ResTable.tsx');
  const sweepView = read('src/pixel-grid/PcaSweep.tsx');
  check('one row per satellite of the list, finest pixels first, a custom sensor only while it is in use',
    /function ladderRungs\(current: \{ id: string; res: number; sigmaX: number; sigmaY: number \}\): Rung\[\]/.test(sensors)
    && /if \(src\.id === 'custom' && !here\) continue;/.test(sensors) && /sort\(\(a, b\) => a\.r\.res - b\.r\.res \|\| a\.k - b\.k\)/.test(sensors));
  check('each at its own pixel size and blur, the one selected as it stands on the page',
/\{ id: src\.id, name: src\.short, res: current\.res, sigmaX: current\.sigmaX, sigmaY: current\.sigmaY, anyPosition: src\.kind !== 'catalog' \}/.test(sensors)
    && /\{ id: src\.id, name: src\.short, res: src\.res, sigmaX: src\.psf, sigmaY: src\.psf, anyPosition: src\.kind !== 'catalog' \}/.test(sensors)
    && /ladderRungs\(\{ id: gridApi\.sourceId, res: build\?\.res \?\? gridApi\.pxSize, sigmaX, sigmaY \}\)/.test(hook));
  // A click selects another satellite. Were a rung computed from the sensor selected, every click would rebuild the ladder.
  check('a rung is computed from its own satellite, never from the sensor selected, so a click rebuilds nothing',
/const sensorL: SensorParams = \{ sigmaX: rung\.sigmaX, sigmaY: rung\.sigmaY, mixThreshold: threshold \/ 100, anyPosition: rung\.anyPosition, placeHeldM: placedCe90\(ctx, rung\.id, r\) \};/.test(read('src/pixel-grid/ladder-step.ts'))
    && /\[aoi, fieldRing, build\?\.epsg, ladderSig, threshold, gridApi\.geoManual, gridApi\.geoTyped, gridApi\.placeFor\]\);/.test(hook)
    && /\(ladderCtx \? ladderStep\(ladderCtx, rotationDeg, rung, asDrawn\) : null\), \[ladderCtx\]\);/.test(hook)
    && /const rungKey = \(g: Rung\) => `\$\{g\.id\}\|\$\{g\.res\}\|\$\{g\.sigmaX\}\|\$\{g\.sigmaY\}`;/.test(hook)
    && /const key = `\$\{rot\}\|\$\{which\}\|\$\{rungKey\(g\)\}`;/.test(hook));
  check('a click on a row selects its satellite, pixel size and blur with it',
    /const pickSat = \(id: string\) => \{ if \(id !== sourceId\) setSourceId\(id\); \};/.test(pca));
  check('rows are told apart by satellite, never by pixel size: two satellites share 0.5 m, two share 30 m',
    !/Math\.abs\(s\.res - /.test(pca) && !/Math\.abs\(activeRes/.test(table) && !/activeRes/.test(sweepView)
    && /const twin = pairCharts\.find\(p => p\.id === c\.id\);/.test(sweepView) && /<React\.Fragment key=\{s\.id\}>/.test(table));
  check('a row names its satellite and the pixel size it was computed at',
    /\{s\.name\}<\/span>/.test(table) && /\{s\.res\} m\{s\.partial \?/.test(table) && /Across satellites/.test(pca));
}

console.log('\nU-speed. what keeps the page fast on a slow computer');
// Measured with the CPU slowed four times. Building the satellites table held
// the page for 23 s in slices of up to 2 s on a real trial; typing a plot size
// held it 2.4 s; a pan restyled and redrew every pixel. Each rule below is one
// of the reasons it no longer does, and none of them shows in a type check.
{
  const hook = read('src/pixel-grid/use-simulation.ts');
  const pool = read('src/pixel-grid/ladder-pool.ts');
  const worker = read('src/pixel-grid/ladder.worker.ts');
  const rung = read('src/pixel-grid/ladder-step.ts');
  const map = read('src/pixel-grid/FieldMap.tsx');
  const layers = read('src/pixel-grid/map-layers.tsx');
  const grid = read('src/pixel-grid/use-grid.ts');
  const lattice = read('src/pixel-grid/s2-grid.ts');
  const engine = read('src/pixel-grid/simulate.ts');
  const turn = read('src/pixel-grid/imported-rotate.ts');
  const card = read('src/pixel-grid/steps/PlotSize.tsx');
  const sim = read('src/pixel-grid/steps/SimStep.tsx');
  const pca = read('src/pixel-grid/steps/PcaStep.tsx');
  // The table is built away from the page, and on the page only where there are no workers.
  check('the satellites table is built in workers, and on the page only for a browser without them',
    /const pool = ladderCtx \? ladderPool\(\) : null;/.test(hook) && /if \(pool && !pool\.failed && ladderCtx\) \{/.test(hook)
    && /if \(gen === sweepGen\.current && pool\.failed\) setTimeout\(next, 0\);/.test(hook));
  check('a worker computes a rung with the function the page would run',
    /const step = ladderStep\(ctx, m\.rot, m\.rung, m\.asDrawn\);/.test(worker) && /export function ladderStep\(ctx: LadderContext, rotationDeg: number, rung: Rung, asDrawn = true\): SweepStep \{/.test(rung));
  check('one rung per worker at a time, so a design that moves on drops what was still waiting',
    /if \(slot\.job\) continue;/.test(pool) && /for \(const j of queue\.splice\(0\)\) j\.reject\(new Error\('stale'\)\);/.test(pool));
  check('a ladder that was overtaken commits nothing', /steps => \{ if \(gen === sweepGen\.current\) commit\(/.test(hook));
  check('the hook file does not reach the worker: a rung imports no React', !/from 'react'/.test(rung) && !/from '\.\/use-simulation'/.test(rung) && !/from '\.\/use-simulation'/.test(worker));
  // Counting needs verdicts only, and a pixel that cannot matter is not simulated.
  check('a placement search counts on the verdicts alone',
/const layoutOf = \(plan: BlockPlan\): SimLayout => \(\{ pattern: 'block', width: 2, spacing: 0, rotationDeg, block: plan \}\);/.test(engine)
    && /const nominal = fieldVerdicts\(box, origin, layoutOf\(plan\), sensor\);\s*const pure = pureVerdictCount\(nominal\);/.test(engine) && /const verdicts = fieldVerdicts\(box, \[ox0 \+ du, oy0 \+ dv\], layout, sensor\);/.test(engine)
    && /const verdicts = fieldVerdicts\(\{ res: r, utmBounds: \[e0, n0, e1, n1\] \} as unknown as S2Grid, \[0, 0\], layout, sensor, keep\);/.test(turn));
  check('the driver has its own path through the engine, and aggregate is still what it must equal',
    /const lean = leanAggregate\(grid, patternOrigin, layout, sensor, null, false\);\s*if \(!lean\) return simulateFieldReference\(/.test(engine)
    && /export function simulateFieldReference\(/.test(engine) && /export function aggregate\(/.test(engine));
  // The map: one identity per style, one feature per look.
  check('no overlay style is a function made in a render',
    !/<GeoJSON[^>]*style=\{\([^)]*\) =>/.test(map) && !/<GeoJSON[^>]*style=\{\([^)]*\) =>/.test(layers)
    && /style=\{pureStyle\}/.test(map) && /style=\{selectionStyle\}/.test(map) && /style=\{simSetStyle\}/.test(map) && /style=\{fieldOutlineStyle\}/.test(map));
  check('pixels that share a look are one feature, drawn in one stroke',
    /geometry: \{ type: 'MultiLineString', coordinates: rings \}/.test(lattice)
    && /gridOutline\(renderGrid\)/.test(grid) && /gridOutline\(renderGrid, inField\.mask\)/.test(grid)
    && /const lines = cellLines\(\{ lines: true as const \}, all\);/.test(hook)
    && /for \(const \[fill, rings\] of byColor\) fills\.push\(\.\.\.cellFills\(\{ fill \}, rings\)\);/.test(hook));
  // closePath slows with every sub-path already in the path: one polygon of
  // 15,000 squares held a pan for three seconds in that call alone.
  check('outlines are lines, never one polygon of thousands of rings, and fills come in small sets',
    /export const CELLS_PER_FILL = 64;/.test(lattice) && /rings\.slice\(i, i \+ CELLS_PER_FILL\)\.map\(ring => \[ring\]\)/.test(lattice)
    && !/type: 'MultiPolygon', coordinates: rings\.map/.test(lattice));
  check('Real field mode draws the simulation\'s own pixels, as one set', /const d = \(shownSim \? simCells : null\) \?\? \(fieldOnly \? fieldGeojson : null\) \?\? geojson;/.test(map));
  // The first paint waits for nothing it does not show.
  check('the plot-size card computes nothing in the render that first shows it', /const d = useDeferredValue\(inputs, null\);/.test(card) && /if \(!d \|\| !\(d\.a > 0\)/.test(card));
  check('the charting library is fetched when a chart is first shown, not with the page',
    /const SeasonChart = lazy\(\(\) => import\('\.\/SeasonChart'\)\);/.test(sim) && !/from 'recharts'/.test(sim)
    && /const PcaSimVisual = lazy\(\(\) => import\('\.\.\/PcaSimVisual'\)\);/.test(pca) && !/from 'recharts'/.test(pca));
  // On a slow line. Measured on DevTools' Slow 3G: ten seconds of an empty
  // page, and a stylesheet that could not be applied before Google's fonts and
  // unpkg had both answered.
  {
    const html = read('pixel-grid.html');
    const entry = read('src/pixel-grid/main.tsx');
    const css = read('src/index.css');
    check('the page says it is loading before its script has arrived',
      /<div id="root"><div class="boot"><b>Pixel Grid Designer<\/b><span>Loading<\/span><\/div><\/div>/.test(html) && /\.boot \{/.test(html));
    check('no third party stands before the first paint: Leaflet\'s stylesheet is bundled, ahead of the page\'s own',
      !/unpkg\.com/.test(html) && /import 'leaflet\/dist\/leaflet\.css';\s*import '\.\.\/index\.css';/.test(entry));
    check('and the fonts are fetched without holding the page',
      !/@import url\(/.test(css) && /fonts\.googleapis\.com\/css2[^"]*display=swap" media="print" onload="this\.media='all'"/.test(html)
      && /fonts\.googleapis\.com\/css2[^"]*display=swap" media="print" onload="this\.media='all'"/.test(read('index.html')));
    check('step 4\'s files are fetched once the page is up, so that it does not open on the network',
      /void import\('\.\/PcaSimVisual'\)/.test(entry) && /prefetchLadderWorker\(\);/.test(entry) && /window\.setTimeout\(later, 6000\);/.test(entry)
      && /new Worker\(ladderWorkerUrl, \{ type: 'module' \}\)/.test(pool) && /import ladderWorkerUrl from '\.\/ladder\.worker\?worker&url';/.test(pool));
    check('unless the reader asked their browser to save data', /if \(saving\) return;/.test(entry));
  }
  check('a season is built once per species for the chart, not once per day', /const seasons = speciesD\.map\(s => makeTruth\(s\.truth, TMAX, parsOf\(s\)\)\);/.test(hook) && !/truthAt\(/.test(hook));
}

console.log('\nU-suggest. a block trial built from what is asked of it');
// Step 3 offers to build the trial from four figures: species, repetitions,
// pixels per micro-plot, and a satellite. The search is in suggest-design.ts,
// which the engine suite runs; what can only be read is how the page uses it.
{
  const step = read('src/pixel-grid/steps/SimStep.tsx');
  const panel = read('src/pixel-grid/steps/SuggestDesign.tsx');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const search = read('src/pixel-grid/suggest-design.ts');
  check('the panel is offered for every layout the page lays out itself, as one of the step\'s folds',
    /\{pattern !== 'imported' && \(\s*<Disclosure label="Suggest a design" open=\{at\('suggest'\)\} onToggle=\{fold\('suggest'\)\}>\s*<SuggestDesign \{\.\.\.p\} \/>/.test(step));
  check('it holds nothing itself: step 3 forgets what it holds when folded', !/useState\(|useRef\(/.test(panel)
    && /usePersistentState<SuggestAsk>\('suggestAsk'/.test(shell));
  check('the four things asked: species, repetitions, pixels per plot, and a satellite of the table',
    /label="Species" value=\{ask\.species\}/.test(panel) && /label=\{most \? 'Repetitions \(most\)' : 'Repetitions'\} value=\{ask\.reps\}/.test(panel)
    && /label="Pixels \/ plot" value=\{p\.wantPure\} onChange=\{p\.setWantPure\}/.test(panel)
    && /const sats = ladderRungs\(\{ id: sourceId, res, sigmaX, sigmaY \}\);/.test(panel));
  // The same figure as the plot-size card's last row, and the same satellites as the table: one page, one set of numbers.
  check('the pixels asked for are the plot-size card\'s own figure', /pixels: wantPure,/.test(shell));
  check('with a geolocation error the count is the pixels that hold within that satellite\'s CE90, unless the reader says otherwise',
    /const ce90M = suggestAsk\.hold \? Math\.round\(gridApi\.ce90At\(r, sat\.id\) \* 100\) \/ 100 : 0;/.test(shell) && /\{ce90 > 0 && \(/.test(panel));
  // Four settings in one go, or the trial on the map is not the trial that was counted.
  check('a build writes the layout, the design, the angle and the satellite together',
    /exp\.setPattern\('block'\);\s*exp\.setBlockDesign\(built\.design\);\s*exp\.setRotation\(angle\);\s*setAdopted\(null\);\s*if \(sat\.id !== gridApi\.sourceId\) gridApi\.setSourceId\(sat\.id\);/.test(shell));
  check('the plot is counted at the phase the page will stake it at, on the area the trial ends up in',
    /return stakeMesh\(\[Math\.floor\(\(e0 - pE\) \/ r\) \* r \+ pE, Math\.floor\(\(n0 - pN\) \/ r\) \* r \+ pN, Math\.ceil\(\(e1 - pE\) \/ r\) \* r \+ pE, Math\.ceil\(\(n1 - pN\) \/ r\) \* r \+ pN\], r\)\?\.steps;/.test(shell)
    && /let built = found && found\.fits !== false \? found : aoi && had \? ask\(field, stepsOn\(aoi\), turned \? countOn\(aoi, fieldRing\) : undefined\) : null;/.test(shell) && /const need = stepsOn\(box\);\s*if \(need === steps\) break;/.test(shell));
  // The first version carried over the design's own alleys, the layout's
  // defaults, and built a trial with dirt strips nobody had asked for.
  check('the alleys are asked for in the panel, none by default, and never the design\'s leftovers',
    /plotAlley: suggestAsk\.plotAlley, blockAlley: suggestAsk\.blockAlley,/.test(shell) && !/plotAlley: exp\.blockDesign\.plotAlley/.test(shell)
    && /hold: true, plotAlley: 0, blockAlley: 0 \}\)/.test(shell)
    && /label="Plot alley" value=\{ask\.plotAlley\}/.test(panel) && /label="Block alley" value=\{ask\.blockAlley\}/.test(panel));
  check('the randomisation is the design\'s own', /seed: exp\.blockDesign\.seed/.test(shell));
  // "plots of 10.5 x 11.5 m" stayed under the button after a plot-size row had made them 8.5 x 9.1.
  check('what was built is described only while the page still holds it',
    /outcome: outcomeStands \? suggestOutcome : null/.test(shell)
    && /\['nSpecies', 'nBlocks', 'blocksPerRow', 'plotLength', 'plotWidth', 'plotAlley', 'blockAlley'\] as const\)\.every\(k => builtDesign\[k\] === exp\.blockDesign\[k\]\)/.test(shell)
    && /suggestOutcome\.satId === gridApi\.sourceId/.test(shell));
  check('the engine has the last word on the plot the search settles on',
    /const counted = plotPixels\(mini\(best\.pu, best\.pv\), res, sensor, ce90M, steps\);\s*if \(\(counted\.held \?\? counted\.pure\) >= pixels\) return \{ \.\.\.best, \.\.\.counted \};\s*refused\.add\(/.test(search));
  check('what the reader is told afterwards is the satellites table\'s own count on this field',
    /if \(row\.plots\) onField = \{ pure: row\.plots\.min, held: row\.plotsRobust\?\.min \?\? null \};/.test(shell) && /the field's edge cuts the trial/.test(panel));
  check('a trial that cannot be built says why', /No plot up to 1000 m keeps/.test(panel));
  // "it shouldnt require to draw an experiment area": Build was greyed out with
  // no area, step 3 was locked, and a small area got "draw a larger field".
  check('no experiment area is needed: the button does not wait for one, and step 3 is open without one',
    // Only "Coarsest that fits the field" waits for one: it is the field it has to fit (2026-11-24).
    /disabled=\{busy \|\| !sat \|\| noField\}/.test(panel) && /const noField = \(fit \|\| most\) && !p\.area\.aoi;/.test(panel) && !/disabled=\{[^}]*aoi/.test(panel)
    && /onClick=\{\(\) => toggleStep\('sim'\)\} enabled>/.test(step) && !/Draw an experiment area in step&nbsp;1 first/.test(step));
  // A field drawn is never replaced (2026-11-25: "it doesnt respect my field boundaries. it creates a new one"):
  // only with no field at all is one made around the trial.
  check('with no area the build makes one around the trial, and a field drawn is never replaced',
    /if \(!aoi && !built\) \{/.test(shell) && /if \(area\) setFieldBox\(ground\);/.test(shell)
    && /area = \{ how: 'made', u: e1 - e0, v: n1 - n0 \};/.test(shell) && !/'replaced'/.test(shell) && !/'replaced'/.test(panel)
    && /if \(aoi && built && built\.fits === false\) \{\s*setSuggestOutcome\(\{ \.\.\.said, built: null, onField: null, area: null, tooBig: \{ footprint: built\.footprint \} \}\);\s*return;/.test(shell)
    && /A field you drew is never changed/.test(read('pixel-grid-docs.html')));
  check('in the middle of the area there was, or of the map, with a margin that keeps the trial off the edge',
    /const centre: \[number, number\] = aoi \? \[\(aoi\[0\] \+ aoi\[2\]\) \/ 2, \(aoi\[1\] \+ aoi\[3\]\) \/ 2\]\s*: view \? \[view\.lng, view\.lat\]/.test(shell)
    && /const margin = Math\.max\(3 \* r, 0\.05 \* Math\.max\(u, v\), 5\);/.test(shell) && /box = areaFor\(own\.footprint\[0\], own\.footprint\[1\]\);/.test(shell));
  // The trial a search already found on the field is built as it is, not asked for twice (Neon, 2026-11-25).
  check('an area that holds the trial is left as the reader drew it', /let built = found && found\.fits !== false \? found : aoi && had \? ask\(field, stepsOn\(aoi\), turned \? countOn\(aoi, fieldRing\) : undefined\) : null;/.test(shell));
  // The pixel to spare is said, or a trial smaller than the field read as too large for it (Neon, 2026-11-25).
  check('and the reader is told when the area was made, or why nothing was built', /Experiment area made around it/.test(panel)
    && /Nothing was built: the smallest trial for \{o\.sat\} · \{o\.res\} m, .* does not fit the field .* with a pixel to spare all round\./.test(panel)
    && /and a pixel to spare all round\.<\/>/.test(panel));
  check('a page-made area does not send the reader to step 2, as a drawn one does',
    /const setFieldBox = useCallback\(\(b: LngLatBounds\) => \{\s*setAoi\(b\);\s*setAoiPoly\(null\);\s*setDrawKind\(null\);\s*forgetPreTrial\(\);\s*\}, \[\]\);/.test(read('src/pixel-grid/use-area.ts')));
  check('step 3 names its design in the header with or without an area', !/const simSummary = !aoi/.test(read('src/pixel-grid/use-simulation.ts')));
}

console.log('\nU-compact. step 3 is folds, one open at a time');
// "Too much together on screen": the step was one column of the design's nine
// fields, a summary, the suggestion, the plot-size table, the crops and the
// noise, about 1,100 px of it in a panel that shows 450.
{
  const step = read('src/pixel-grid/steps/SimStep.tsx');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const panel = read('src/pixel-grid/steps/SuggestDesign.tsx');
  const folds = (step.match(/<Disclosure\b/g) || []).length;
  // "for the noise and purity threshold: remove the tab. put the purity in the Design tab. for the noise
  // parameters of the growth curves, put them in the growth curves tab" (2026-11-24).
  check('everything in the step is a fold: the satellite, the design, the suggestion, the plot size, the crops', folds === 6
    && step.indexOf("open={at('sat')}") < step.indexOf("open={at('design')}")
    && ['sat', 'design', 'suggest', 'size', 'curves'].every(id => new RegExp(`open=\\{at\\('${id}'\\)\\} onToggle=\\{fold\\('${id}'\\)\\}`).test(step))
    && !/at\('noise'\)|Noise & purity threshold/.test(step) && !/'noise'/.test(read('src/pixel-grid/steps/props.ts')),
    `${folds} folds`);
  check('one open at a time, and the choice is remembered',
    /const fold = \(id: SimSection\) => \(\) => setSimSection\(cur => \(cur === id \? null : id\)\);/.test(step)
    && /usePersistentState<SimSection>\('simFold', null,/.test(shell));
  // Nothing has to be open to be read.
  check('a shut fold says what it holds: the design by its figures, and the purity is set in it',
    /`Design · \$\{layoutName\} · \$\{blockDesign\.nSpecies\} species × \$\{blockDesign\.nBlocks\} · \$\{blockDesign\.plotLength\} × \$\{blockDesign\.plotWidth\} m`/.test(step)
    && /`Design · \$\{layoutName\} · \$\{stripWidth\} m wide/.test(step)
    && /<NumField label=\{`Purity \(ε = \$\{100 - threshold\} %\)`\} value=\{threshold\} onChange=\{setThreshold\} min=\{50\} max=\{99\} unit="%" \/>/.test(step)
    && step.indexOf("open={at('design')}") < step.indexOf('Purity (ε') && step.indexOf('Purity (ε') < step.indexOf("open={at('suggest')}"));
  // "make all subtabs closed by default and emphasise more the fact that they
  // are subtabs and can be opened"
  check('every fold is shut to begin with, and choosing another layout opens none', !/setSimSection\('design'\)/.test(step)
    && /<LayoutSelect pattern=\{pattern\} setPattern=\{setPattern\} selectClass=\{SELECT\} \/>/.test(step));
  // "put the tab where we select the arrangement in the design subtab"
  check('the arrangement is chosen inside the Design fold, whose title names it when shut',
    /<Disclosure label=\{designLabel\} open=\{at\('design'\)\} onToggle=\{fold\('design'\)\}>\s*\{\/\*[\s\S]*?\*\/\}\s*<LayoutSelect pattern=\{pattern\}/.test(step)
    && !/<LayoutSelect bare/.test(step)
    && /const layoutName = \(PATTERNS\.find\(q => q\.id === pattern\)\?\.label \?\? ''\)\.replace\(/.test(step));
  {
    const ui = read('src/pixel-grid/ui.tsx');
    check('a fold\'s header is drawn as a row to press: framed, tinted, with an arrow that turns when it opens',
      /<button type="button" onClick=\{onToggle\} aria-expanded=\{open\}/.test(ui)
      && /rounded-md border px-2\.5 py-1\.5/.test(ui) && /'border-white\/10 bg-white\/\[0\.04\] text-neutral-300 hover:border-white\/25/.test(ui)
      && /\$\{open \? 'text-sky-400' : '-rotate-90 text-neutral-400/.test(ui));
    check('and the open one stands out from the shut ones', /\? 'border-sky-500\/40 bg-sky-500\/10 text-white'/.test(ui));
  }
  check('the plot-size card and the design summary are inside folds, not always on screen',
    /<Disclosure label="Plot size required" open=\{at\('size'\)\} onToggle=\{fold\('size'\)\}>\s*<PlotSizeCard \{\.\.\.p\} \/>/.test(step)
    && step.indexOf("open={at('design')}") < step.indexOf('<BlockSummary')
    && step.indexOf('<BlockSummary') < step.indexOf('</Disclosure>', step.indexOf("open={at('design')}")));
  // "also in the build trial settings add purity threshold"
  check('the build settings carry the purity threshold, and it is the page\'s own',
    /const \{ threshold, setThreshold \} = p\.exp;/.test(panel) && /<NumField label=\{purityLabel\} value=\{threshold\} onChange=\{setThreshold\} min=\{50\} max=\{99\} unit="%"/.test(panel)
    // The purity labelled with its epsilon in Suggest a design, and the plot-size card in purity, not epsilon (2026-11-24).
    && /const purityLabel = `Purity \(ε = \$\{100 - threshold\} %\)`;/.test(panel) && /purity \{threshold\} %<\/span>/.test(read('src/pixel-grid/steps/PlotSize.tsx'))
    && !/ε = \{eps\} %/.test(read('src/pixel-grid/steps/PlotSize.tsx'))
    && /threshold: exp\.threshold \/ 100, anyPosition: sat\.anyPosition, placeHeldM, ce90M,/.test(shell));
  check('a build described under the button is gone once the threshold is another', /&& suggestOutcome\.threshold === exp\.threshold/.test(shell));
  // Neon's review, 2026-11-25: a build cut into steps went on in a hidden tab only when a frame came, wrote over
  // what was typed meanwhile, put its trial on a field redrawn since, and wrote the page before its last count.
  check('a build goes on in a hidden tab, stops when the field or layout changes under it, and writes the page last',
    /requestAnimationFrame\(go\);\s*window\.setTimeout\(go, 50\);/.test(shell) && /return run === buildRun\.current;/.test(shell)
    && /useEffect\(\(\) => \{ buildRun\.current\+\+; \}, \[aoi\?\.join\(','\), fieldRing, exp\.pattern\]\);/.test(shell)
    && /setSuggestAsk\(cur => \(\{ \.\.\.cur, reps \}\)\)/.test(shell)
    && shell.indexOf("if (!await step('Counting its pixels on the field'))") < shell.indexOf("exp.setBlockDesign(built.design);"));
  check('a turned trial too large to count at one angle does not stop the search at the others',
    /catch \(e\) \{ error = e instanceof Error \? e\.message : String\(e\); continue; \}/.test(shell));
  check('the repetitions are tried until two counts in a row do not fit',
    /if \(n >= 2 && !tried\[n\]\?\.fits && !tried\[n - 1\]\?\.fits\) break;/.test(shell));
  check('the edge warning compares the table\'s count of the same reading as the build',
    /const table = o\.onField \? \(b\.held !== null \? o\.onField\.held : o\.onField\.pure\) : null;/.test(panel));
  // "i dont specify sattelite [...] i just say the species and the number of pixels and it gives me the biggest gsd that works" (2026-11-24).
  check('the satellite can be the coarsest that fits the field: the list from the largest pixel down, each at its own blur and CE90, the first whose trial fits',
    /export const SUGGEST_FIT = 'fit';/.test(panel) && /\{p\.exp\.pattern === 'block' && <option value=\{SUGGEST_FIT\}>Coarsest that fits the field<\/option>\}/.test(panel)
    && /const fitSearch = suggestAsk\.sat === SUGGEST_FIT && exp\.pattern === 'block';/.test(shell)
    // Native multispectral products only: a trial is not designed on pansharpened pixels (Neon, 2026-11-25).
    && /const fitOrder = fitSearch \? sats\.filter\(g => g\.id !== 'custom' && !\/pansharpened\/i\.test\(SOURCES\.find\(s => s\.id === g\.id\)\?\.provider \?\? ''\)\)\.sort\(\(a, b\) => b\.res - a\.res\) : \[\];/.test(shell)
    && /const on = onTheField\(g\);\s*if \(on\.fits\) \{ sat = g; angle = on\.deg; found = on\.tried; break; \}/.test(shell)
    // A CE90 typed holds every satellite to it, and is said; one of 0 leaves no box to tick.
    && /const ce90 = fit \? \(geoTyped \? Math\.round\(geoManual \* 100\) \/ 100 : 1\)/.test(panel) && /\{fit && !geoTyped \? '' : ` \(\$\{ce90\} m\)`\}/.test(panel)
    && /\{noField \? 'Draw the field first'/.test(panel) && /Coarsest that fits: <b className=\{strong\}>/.test(panel)
    && read('pixel-grid-docs.html').includes('<span class="f">Coarsest that fits the field</span> names none'));
}

console.log('\nU-seat. a block trial sits inside its field');
{
  // "sometimes it places the trials badly": the trial went on the middle of the
  // field's box, which on a traced parcel can be at its edge. The map, the
  // satellites table and the suggestion all place it through one function.
  const hook = read('src/pixel-grid/use-simulation.ts');
  const rung = read('src/pixel-grid/ladder-step.ts');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  check('the map\'s trial and the table\'s are seated by the same function, on the field\'s outline',
    /const place = seatedPlacement\(blockDesign, fieldRing, aoi, epsg, fieldBounds, fieldOrigin, rotation, pixelSize, OPTIMIZE_PLACEMENT\);/.test(hook)
    && /seatedPlacement\(blockDesign, fieldRing, aoi, epsg, \[e0, n0, e1, n1\], base, rotationDeg, r, OPTIMIZE_PLACEMENT\)/.test(rung)
    && !/blockPlacement\(/.test(hook) && !/blockPlacement\(/.test(rung));
  check('the map\'s trial is placed again when the outline changes', /rotation, pixelSize, fieldRing, aoi\?\.join\(','\), epsg,/.test(hook));
  check('the experiment is given the field\'s outline', /epsg: gridApi\.build\?\.epsg \?\? null, aoi, fieldRing,/.test(shell));
  check('the suggestion asks whether the outline holds the trial, and shows the trial where it was seated',
    /const fitsField = \(u: number, v: number\) => !!aoi && trialFitsField\(fieldRing, aoi, epsg, u, v, angle, r\);/.test(shell)
    && /fitsField: field \? fitsField : undefined/.test(shell)
    && /fieldSeat\(ring, ground, epsg, built\.footprint\[0\], built\.footprint\[1\], angle\)\?\.centre/.test(shell));
}

console.log('\nU-angle. a trial can be built at an angle');
{
  // "add a rotation possibility in the design trial"
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const panel = read('src/pixel-grid/steps/SuggestDesign.tsx');
  const search = read('src/pixel-grid/suggest-design.ts');
  check('the build settings ask for the angle, beside the satellite',
    // In tenths: a field's direction is rarely a whole number, and a whole-number field cut it on leaving (Neon, 2026-11-25).
    /<NumField label="Angle" value=\{Math\.round\(\(ask\.angle \?\? 0\) \* 10\) \/ 10\} onChange=\{set\('angle'\)\} min=\{-90\} max=\{90\} step=\{0\.1\} unit="°"/.test(panel)
    && /value=\{Math\.round\(rotation \* 10\) \/ 10\} onChange=\{setRotation\} min=\{-90\} max=\{90\} step=\{0\.1\} unit="°"/.test(read('src/pixel-grid/steps/controls.tsx'))
    && /<select className=\{`\$\{SELECT\} col-span-2`\}/.test(panel));
  check('a request saved before the angle existed is still read, as along the pixel rows',
    /\(v as SuggestAsk\)\.angle === undefined \|\| inRange\(-90, 90\)\(\(v as SuggestAsk\)\.angle\)/.test(shell) && /const askedAngle = suggestAsk\.angle \?\? 0;/.test(shell));
  // "this one could fit in if it was rotated" (2026-11-25): at the angle asked, else along the field's two directions.
  check('a trial that does not fit the field at the angle asked is tried along the field\'s own two directions',
    /const fieldDeg = aoi \? fieldAngle\(fieldRing, aoi, epsg\) : null;/.test(shell)
    && /\[askedAngle, \.\.\.\[fieldDeg, fieldDeg <= 0 \? fieldDeg \+ 90 : fieldDeg - 90\]\.filter\(d => Math\.abs\(d - askedAngle\) > 1e-6\)\]/.test(shell)
    && /for \(const \[k, deg\] of angles\.entries\(\)\) \{\s*const w = withSat\(g, deg\);/.test(shell) && /export function fieldAngle\(fieldRing: Poly \| null, aoi: LngLatBounds \| null, epsg: number\): number \| null/.test(read('src/pixel-grid/trial-seat.ts'))
    && /\{o\.alongField && ' along the field'\}/.test(panel));
  // "i cant force an angle in the suggest design" (2026-11-25): turning along the field is a choice, on by default.
  check('turning along the field can be refused: the angle typed, or nothing',
    /const angles = fieldDeg == null \|\| suggestAsk\.alongField === false \? \[askedAngle\]/.test(shell)
    && /checked=\{ask\.alongField !== false\} onChange=\{e => set\('alongField'\)\(e\.target\.checked\)\}/.test(panel)
    && /Turn it along the field if it does not fit/.test(panel) && /\(v as SuggestAsk\)\.alongField === undefined \|\| isBool/.test(shell)
    && /Untick <i>Turn it along the field if it does not fit<\/i> to keep the angle typed/.test(read('pixel-grid-docs.html')));
  check('and what Build calls fitting leaves a pixel to spare all round, as Most in this field does',
    /const fitsField = \(u: number, v: number\) => !!aoi && trialFitsField\(fieldRing, aoi, epsg, u, v, angle, r\);/.test(shell)
    // A traced outline with no seat holds no trial, whatever its box (Neon, 2026-11-25).
    && /if \(fieldRing && fieldRing\.length >= 3 && !isBoxRing\(fieldRing, aoi\)\) return false;/.test(read('src/pixel-grid/trial-seat.ts')));
  check('the trial is built at that angle, and the page is turned to it',
    /rotationDeg: angle, countAt,/.test(shell) && /exp\.setRotation\(angle\);/.test(shell) && !/exp\.setRotation\(0\)/.test(shell));
  check('a turned trial is sized on the satellites table\'s own count, on the ground it will lie on',
    /const c = blockPlotCounts\(\{\s*aoi: ground, fieldRing: ring, epsg, threshold: exp\.threshold, blockDesign: design,/.test(shell)
    && /own = ask\(null, steps, turned \? countOnOwn : undefined\);/.test(shell)
    && /const alongPixels = Math\.abs\(deg % 90\) < 1e-9, sideways = alongPixels && Math\.abs\(deg % 180\) > 1e-9;/.test(search)
    && /if \(!alongPixels\) return suggestTurned\(ask, nSpecies, nBlocks, pixels, deg\);/.test(search));
  // "it looks like it could fit more repetitions by rotating the trial no ?" (2026-12-07): at 0.4 m the
  // table's 20,000 pixels refused every turned trial worth trying along the field.
  check('the build counts a turned trial past the table\'s bound, and tries along the field only what the field holds',
    /\}, angle, sat, \{ maxCells: SUGGEST_MAX_CELLS \}\);/.test(shell)
    && /w\.turned \? w\.countOn\(aoi!, fieldRing\) : undefined, n, k > 0\)/.test(shell)
    && /counted\.set\(key, within && !\(ask\.fitOnly && holds\(perRow, pu, pv\) === false\) \? countAt\(design\(perRow, pu, pv\)\) : null\);/.test(search));
  check('with the box unticked it holds against no geolocation error, as along the rows',
    /geoAuto: false, geoManual: suggestAsk\.hold \? gridApi\.geoManual : 0, geoProvider: suggestAsk\.hold && !gridApi\.geoTyped,/.test(shell));
  check('the area made for a turned trial holds the trial\'s own box',
    /return \(u: number, v: number\): \[number, number\] => \[\(u \* cosA \+ v \* sinA\) \/ 2, \(u \* sinA \+ v \* cosA\) \/ 2\];/.test(shell)
    && /const \[bu, bv\] = halfBox\(u, v\), hu = bu \+ margin, hv = bv \+ margin;/.test(shell));
  check('the summary says the angle, and that the figure is the worst plot\'s',
    /\{b\.angle !== 0 \? <>, turned \{b\.angle\}°\{o\.alongField && ' along the field'\}<\/> : o\.alongField && ', along the field'\}/.test(panel) && /\{offRows\(b\.angle\) && 'at least '\}/.test(panel));
  check('and it stands only while the page is at the angle it was built at', /exp\.rotation === suggestOutcome\.angle/.test(shell));
  check('the table\'s figure under the summary is read at the same angle',
    /layout: \{ pattern: 'block', width: exp\.stripWidth, spacing: exp\.spacing, rotationDeg: angle \},\s*importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined,\s*geoAuto: false, geoManual: gridApi\.geoManual, geoProvider: !gridApi\.geoTyped, placeFor: gridApi\.placeFor,\s*\}, angle, sat, true\);/.test(shell));
}

console.log('\nU-strips. alternating rows and columns are suggested too');
{
  // "also do the suggest design for alternating row or column"
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const panel = read('src/pixel-grid/steps/SuggestDesign.tsx');
  const search = read('src/pixel-grid/suggest-design.ts');
  check('for strips the panel asks for the pixels in a strip, the purity and the alley, and not for species or blocks',
    /const strips = p\.exp\.pattern === 'row' \|\| p\.exp\.pattern === 'col';/.test(panel)
    && /\) : strips \? \(\s*<div className="grid grid-cols-3 gap-2">\s*<NumField label="Pixels \/ strip" value=\{ask\.perStrip \?\? PER_STRIP_DEFAULT\} onChange=\{set\('perStrip'\)\}/.test(panel)
    && /<NumField label="Alley" value=\{ask\.stripAlley \?\? 0\} onChange=\{set\('stripAlley'\)\}/.test(panel));
  check('the alley between strips is its own figure, none unless asked for, and an older saved request still reads',
    /spacing: suggestAsk\.stripAlley \?\? 0, rotationDeg: angle \};/.test(shell) && /suggestStrips\(\{ pattern: kind, \.\.\.sized, base, ring \}\)/.test(shell)
    && /\(v as SuggestAsk\)\.stripAlley === undefined \|\| inRange\(0, 100\)\(\(v as SuggestAsk\)\.stripAlley\)/.test(shell));
  check('the build goes to the strips for those two layouts, whichever the reader has selected',
    /const kind = exp\.pattern === 'row' \|\| exp\.pattern === 'col' \|\| exp\.pattern === 'checker' \? exp\.pattern : null;\s*if \(kind\) \{ if \(named\) buildStrips\(kind, named, epsg, centre, askedAngle\); return; \}/.test(shell));
  check('it writes the layout\'s own fields, the angle and the satellite together',
    /exp\.setStripWidth\(found\.width\);\s*exp\.setSpacing\(found\.spacing\);\s*exp\.setRotation\(angle\);\s*setAdopted\(null\);\s*if \(sat\.id !== gridApi\.sourceId\) gridApi\.setSourceId\(sat\.id\);/.test(shell));
  check('the strips are counted from the corner the page anchors them on',
    /if \(aoi\) found = ask\(aoiUtmOrigin\(aoi, epsg\), fieldRing \? fieldRing\.map\(q => toUtm\.forward\(q\) as \[number, number\]\) : null\);/.test(shell) && /const corner = aoiUtmOrigin\(made, epsg\);\s*if \(corner\[0\] === base\[0\] && corner\[1\] === base\[1\]\) break;/.test(shell)
    && /const \[du, dv\] = bestPhaseOffset\(pattern, res, width, spacing, sensor\.mixThreshold, base\[0\], base\[1\], sensor\);/.test(search));
  check('with no experiment area the page makes one for them', /if \(made\) \{\s*setFieldBox\(made\);/.test(shell) && /Experiment area made for them/.test(panel));
  check('the summary is the strips\' own, and stands only under the layout and the figures it was built for',
    /if \(o\.strips\) return <StripOutcome o=\{o\} box=\{box\} \/>;/.test(panel)
    && /builtStrips \? exp\.pattern === builtStrips\.pattern && holds\(builtStrips\.found\)/.test(shell)
    && /const holds = \(f: \{ width: number; spacing: number \} \| null\) => !f \|\| \(sameSetting && exp\.stripWidth === f\.width && exp\.spacing === f\.spacing\);/.test(shell)
    && /: exp\.pattern === 'block' && \(!builtDesign \|\| \(sameSetting/.test(shell));
  check('turned strips are said to be counted on average', /\{!f\.whole && ' on average'\}/.test(panel));
  // "this would also fit for 10 px, so why is the 10 px much wider": the count
  // asked is the pixels in the whole strip, and the summary says over what
  // length a strip holds it and how many of the field's strips are that long.
  check('the count asked of a strip is its own figure, not the plot-size card\'s pixels across',
    /const pixels = kind === 'checker' \? wantPure : suggestAsk\.perStrip \?\? PER_STRIP_DEFAULT;/.test(shell)
    && /\(v as SuggestAsk\)\.perStrip === undefined \|\| inRange\(1, 2000\)\(\(v as SuggestAsk\)\.perStrip\)/.test(shell));
  check('the summary says over what length a strip holds the count, and how many of the field\'s strips are that long',
    /<b className=\{strong\}>\{o\.pixels\}<\/b> px over <b className=\{strong\}>\{m\(f\.lengthM\)\} m<\/b> of its length\./.test(panel)
    && /On this field \{f\.onField\.enough\} of \{f\.onField\.strips\} strips are that long/.test(panel));
  check('the area made for strips with no field is long enough for them to hold the count',
    /'lengthM' in found \? \(Math\.abs\(angle % 90\) < 1e-9 \? 0\.5 : 0\.75\) \* found\.lengthM \+ 2 \* r : 0\)/.test(shell));
  check('the thinnest strips are tried first, and widened only while the field\'s strips are too short',
    /const first = at\(1\);/.test(search) && /if \(!first \|\| does\(first\) \|\| first\.lengthPx <= 1\) return first\?\.out \?\? null;/.test(search)
    && /const does = \(x: \{ out: StripSuggestion \}\) => !x\.out\.onField \|\| x\.out\.onField\.share >= STRIP_FIELD_SHARE;/.test(search)
    && /if \(across >= pixels \|\| next\.lengthPx <= 1\) break;/.test(search)
    && /const STRIP_FIELD_SHARE = 0\.9;/.test(search));
  // "always put the thinnest rows or columns possible": a pitch between whole
  // pixels lays the strips several ways in turn, and the figure is the fewest.
  check('strips whose pitch is not whole pixels are said to keep at least the figure', /\{f\.whole && !f\.even && 'at least '\}/.test(panel));
}

console.log('\nU-nogrid. the Pixel grid & export step is kept in the code and not shown');
{
  // "remove the pixel grid and export tab (keep in the code just in case but dont show on interface)"
  const props = read('src/pixel-grid/steps/props.ts');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const areaHook = read('src/pixel-grid/use-area.ts');
  const hidden = /export const SHOW_GRID_STEP = false;/.test(props);
  check('one switch says whether the step is shown, and it is off', hidden);
  check('the step is still in the code, rendered only when the switch is on',
    fs.existsSync(path.resolve(ROOT, 'src/pixel-grid/steps/GridStep.tsx')) && /\{SHOW_GRID_STEP && <GridStep \{\.\.\.stepProps\} \/>\}/.test(shell)
    && !/^\s*<GridStep \{\.\.\.stepProps\} \/>/m.test(shell));
  check('the steps left are numbered 1, 2, 3, from the same switch',
    /STEP_NO = SHOW_GRID_STEP \? \{ area: 1, grid: 2, sim: 3, pca: 4 \} : \{ area: 1, grid: 2, sim: 2, pca: 3 \};/.test(props)
    && /<Step n=\{STEP_NO\.area\}/.test(read('src/pixel-grid/steps/AreaStep.tsx')) && /<Step n=\{STEP_NO\.sim\}/.test(read('src/pixel-grid/steps/SimStep.tsx'))
    && /<Step n=\{STEP_NO\.pca\}/.test(read('src/pixel-grid/steps/PcaStep.tsx')) && /<Step n=\{STEP_NO\.grid\}/.test(read('src/pixel-grid/steps/GridStep.tsx')));
  check('a browser left on the hidden step opens the simulation instead, and so does a finished drawing',
    /usePersistentState<'area' \| 'grid' \| 'sim' \| 'pca' \| null>\('activeStep', SHOW_GRID_STEP \? 'grid' : 'sim',/.test(shell)
    && /\(SHOW_GRID_STEP \? oneOf\('area', 'grid', 'sim', 'pca'\) : oneOf\('area', 'sim', 'pca'\)\)\(v\)/.test(shell)
    && /const AFTER_DRAWING = SHOW_GRID_STEP \? 'grid' : 'sim';/.test(areaHook) && (areaHook.match(/onDrawComplete\(AFTER_DRAWING\);/g) || []).length === 2);
  // No sentence on the page sends the reader to a step that is not there.
  const shown = ['src/pixel-grid/steps/AreaStep.tsx', 'src/pixel-grid/steps/SimStep.tsx', 'src/pixel-grid/steps/PcaStep.tsx', 'src/pixel-grid/steps/SuggestDesign.tsx',
    'src/pixel-grid/steps/PlotSize.tsx', 'src/pixel-grid/steps/controls.tsx', 'src/pixel-grid/FieldMap.tsx', 'src/pixel-grid/PcaSweep.tsx', 'src/pixel-grid/ResTable.tsx'];
  const strays = [];
  for (const f of shown) {
    read(f).split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/\{\/\*.*?\*\/\}/g, '');
      if (/^\s*(\*|\/\*)/.test(line)) return;
      if (/step(&nbsp;| )2/.test(code) && !/SHOW_GRID_STEP/.test(code)) strays.push(`${f.split('/').pop()}:${i + 1}`);
    });
  }
  check('no sentence of the steps shown names step 2 unless the switch is on', strays.length === 0, strays.join(', '));
}

console.log('\nU-nochart. the Chart settings fold is kept in the code and not shown');
{
  // "remove the chart settings subtab"
  const visual = read('src/pixel-grid/PcaSimVisual.tsx');
  check('one switch says whether the fold is shown, and it is off', /const SHOW_CHART_SETTINGS: boolean = false;/.test(visual));
  check('the fold is still in the code, drawn only when the switch is on',
    /\{SHOW_CHART_SETTINGS && tab === 'scatter' && \(\s*<Disclosure\s*label=\{`Chart settings ·/.test(visual));
}

console.log('\nU-noretune. the Retune design fold is kept in the code and not shown');
{
  // "remove the retune design"
  const pca = read('src/pixel-grid/steps/PcaStep.tsx');
  check('one switch says whether the fold is shown, and it is off', /const SHOW_RETUNE: boolean = false;/.test(pca));
  check('the fold is still in the code, drawn only when the switch is on',
    /\{SHOW_RETUNE && \(\s*<Disclosure\s*label=\{pattern === 'imported'\s*\? `Retune design:/.test(pca) && /<\/Disclosure>\s*\)\}\s*<\/div>\s*\) : pcaBusy \? \(/.test(pca));
}

console.log('\nU-every. a design is suggested for every layout, and the 2:2 layouts are not offered');
{
  // "the suggest design should be available for every configuration. also remove all the 2:2"
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const panel = read('src/pixel-grid/steps/SuggestDesign.tsx');
  const engine = read('src/pixel-grid/simulate.ts');
  const list = (engine.match(/export const PATTERNS[^=]*= \[([\s\S]*?)\];/) || ['', ''])[1];
  check('the layouts offered are rows, columns, checkerboard, blocks and a file: no 2:2',
    /id: 'row'/.test(list) && /id: 'col'/.test(list) && /id: 'checker'/.test(list) && /id: 'block'/.test(list) && /id: 'imported'/.test(list) && !/2:2|strip-row-2|strip-col-2/.test(list));
  check('the engine still knows the 2:2 strips: they are only out of the list', /case 'strip-row-2':/.test(engine) && /case 'strip-col-2':/.test(engine));
  check('a checkerboard is asked for by the pixels in a cell, with the purity and the alley',
    /const checker = p\.exp\.pattern === 'checker';/.test(panel)
    && /\{checker \? \(\s*<div className="grid grid-cols-3 gap-2">\s*<NumField label="Pixels \/ cell" value=\{p\.wantPure\} onChange=\{p\.setWantPure\}/.test(panel));
  check('its build sizes the cells and writes the layout\'s own fields',
    /kind === 'checker' \? suggestChecker\(\{ \.\.\.sized, base \}\) : suggestStrips\(\{ pattern: kind, \.\.\.sized, base, ring \}\)/.test(shell) && /\? \{ cells: \{ found: found as CheckerSuggestion \| null \} \}/.test(shell));
  check('its summary is the cells\' own, and stands only while the checkerboard still holds them',
    /if \(o\.cells\) return <CellOutcome o=\{o\} box=\{box\} \/>;/.test(panel) && /: builtCells \? exp\.pattern === 'checker' && holds\(builtCells\.found\)/.test(shell));
}

console.log('\nU-most. the plot-size card says the most pixels the parcel can give');
{
  // "in the plot size required add an option to have the max amount of pure pixels given the parcel"
  const card = read('src/pixel-grid/steps/PlotSize.tsx');
  check('for a block trial on a field it finds the largest plots that fit, a pixel clear of the edge',
    // At the design's angle and along the field's two directions (2026-11-25): the largest plots win.
    /largestPlots\(bd, \(u, v\) => trialFitsField\(fieldRing, aoi, epsg, u, v, angle, res\)\)/.test(card) && /if \(pattern !== 'block' \|\| !aoi \|\| !epsg/.test(card)
    && /for \(const x of \[fieldDeg, fieldDeg <= 0 \? fieldDeg \+ 90 : fieldDeg - 90\]\)/.test(card)
    // On a known grid along the rows, also the plots a whole number of pixels apart (Neon, 2026-11-25).
    && /if \(known && alongRows\(angle\)\) \{/.test(card)
    && /\{largest\.angle !== rotation \? `, turned \$\{largest\.angle\}°` : ''\}/.test(card) && /if \(largest\.angle !== rotation\) setRotation\(largest\.angle\);/.test(card)
    // A field along the rows has 0 and 90 degrees for directions: a block trial differs turned a quarter.
    && /if \(!fieldRing \|\| fieldRing\.length < 3 \|\| isBoxRing\(fieldRing, aoi\)\) return 0;/.test(read('src/pixel-grid/trial-seat.ts')));
  check('it shows what a plot of that size keeps, by the card\'s own count, for each reading',
    /const m = mostE \? engineColumn\(mostE, id\) : null;/.test(card) && /: fewestPure\(mp, \{ \.\.\.v, angleDeg: mostPick\.angle \}\);/.test(card) && /Most in this field:/.test(card));
  // Neon's second review (2026-11-25): "Now" counted each column where that column did best, the map once, by
  // "Place the trial for" (40 m plots on Sentinel-2: 9 pure on the card, 4 on the map). A block trial is now the engine's.
  check('a block trial\'s Now and Most in this field are the satellites table\'s own counts, at the place the map has the trial',
    /return countedOnce\(\{ \.\.\.ctx, blockDesign: design \}, rg, pick \? pick\.angle : d\.angle\);/.test(card)
    && /out = blockPlotCounts\(ctx, angle, rung, \{ mean: true, centres: true \}\);/.test(card)
    && /return id === 'corrected' \? e\.pure : id === 'average' \? e\.mean \?\? null : e\.held;/.test(card)
    && /keeps = nowE\.centres\?\.length && nowE\.edge \? purestOfPlots\(nowE\.centres, plot, v, nowE\.edge\) : keeps;/.test(card)
    && /const engineCtx = pattern === 'block' \? p\.pca\.ladderCtx : null;/.test(card) && /ladderCtx, ladder \};/.test(read('src/pixel-grid/use-simulation.ts')));
  check('the pick is the one whose weakest plot keeps the most of what the trial is placed for, the larger on a tie',
    /const rank = \(e: BlockCounts\): \[number, number\] => \(e\.held === null \? \[e\.pure, 0\] : forPure \? \[e\.pure, e\.held\] : \[e\.held, e\.pure\]\);/.test(card)
    && /pk\.a \* pk\.b > mostPick!\.a \* mostPick!\.b/.test(card));
  check('Undo stands while the design is what Use these set, whatever the pick has become since',
    /const undo = mostUndo && mostUndo\.to\.plotLength === bd\.plotLength/.test(card));
  check('a checkerboard\'s cells repeat at cell and spacing', /pitch: stripWidth \+ \(spacing > 0 \? spacing : 0\), grid: true/.test(card));
  check('the card reads a typed blur as the engine does, never under a pixel\'s own footprint',
    /const sigma = typed > 0 && res > 0 \? Math\.max\(typed, FOOTPRINT_SIGMA \* res\) : typed;/.test(card));
  check('one press sets the design to those plots, arrangement included, rounded down so that they still fit',
    /setBlockDesign\(dd => \(\{ \.\.\.dd, plotLength: largest\.a, plotWidth: largest\.b, blocksPerRow: largest\.perRow \}\)\)/.test(card)
    && /const down = \(m: number\) => Math\.floor\(m \* 10 \+ 1e-6\) \/ 10;/.test(card));
}

console.log('\nU-review. what an outside review of the code found (2026-11-22), and what must not come back');
{
  const step = read('src/pixel-grid/steps/SimStep.tsx');
  const gridStep = read('src/pixel-grid/steps/GridStep.tsx');
  const sensors = read('src/pixel-grid/sensors.ts');
  const verdicts = read('src/pixel-grid/pixel-verdicts.ts');
  const rung = read('src/pixel-grid/ladder-step.ts');
  const hook = read('src/pixel-grid/use-simulation.ts');
  const resolving = read('src/pixel-grid/resolving.ts');
  const seat = read('src/pixel-grid/trial-seat.ts');

  // The satellite, its blur, its CE90 and where each comes from were only in
  // the pixel grid step. Hiding the step hid every assumption the counts rest on.
  check('the satellite, its blur and its CE90 are reached in step 2 while the pixel grid step is hidden',
    /<Disclosure label=\{satLabel\} open=\{at\('sat'\)\} onToggle=\{fold\('sat'\)\}>\s*<SensorPick \{\.\.\.p\} \/>\s*<BlurGeo \{\.\.\.p\} budget=\{false\} \/>/.test(step)
    && /<BlurBudget \{\.\.\.p\} \/>/.test(step));
  check('shut, the fold names the satellite, its CE90 and its blur', /const satLabel = `Satellite · \$\{source\.provider\}/.test(step) && /· CE90 \$\{geoErrM\} m ·/.test(step));
  check('the hidden step and the fold show the same controls, written once',
    /export function SensorPick\(p: StepProps\)/.test(gridStep) && /export function BlurGeo\(p: StepProps & \{ budget\?: boolean \}\)/.test(gridStep)
    && /export function BlurBudget\(p: StepProps\)/.test(gridStep) && (gridStep.match(/onClick=\{setGeoDelivered\}/g) || []).length === 1);

  // A third of a pixel is the note's default. What a provider states for an
  // image as delivered is another figure, and it is shown, with its source.
  const rows = sensors.slice(sensors.indexOf('const SOURCES: Source[] = ['), sensors.indexOf('const GSD_PRESETS'));
  const ids = [...rows.matchAll(/\{ id: '([a-z0-9-]+)'/g)].map(m => m[1]);
  const withGeo = ids.filter(id => new RegExp(`\\{ id: '${id}',[^\\n]*geo: GEO_`).test(rows));
  check('every satellite carries the accuracy its provider states, with where it was read',
    ids.length >= 12 && withGeo.length === ids.length - 1 && !withGeo.includes('custom'), `${withGeo.length} of ${ids.length} rows`);
  check('each of those figures has a source that can be opened',
    (() => { const all = sensors.match(/const GEO_[A-Z0-9]+ = \{[\s\S]*?\};/g) || []; return all.length >= 6 && all.every(g => /ce90M:/.test(g) && /says: '/.test(g) && /label: '/.test(g) && /url: /.test(g)); })());
  check('the panel shows the figure in its field, with the way back beside it, and says where it is from',
    /value=\{geoErrM\}/.test(gridStep) && /onClick=\{setGeoDelivered\}/.test(gridStep) // The CE90 on a row of its own above sigma_geo (2026-11-24), saying whether it is the provider's or typed.
    && /<Row name="CE90" val=\{geoErrM > 0 \? m\(geoErrM\) : 'none'\} note=\{geoErrM > 0 \? \(delivered \? 'as delivered' : 'typed'\) : undefined\} \/>\s*<Row name=\{<>σ<sub>geo<\/sub><\/>\} val=\{m\(geo\)\} \/>/.test(gridStep)
    // Whose statement it is, and the link to it, are the documentation's: no link in the panel.
    && !/geo\.url/.test(gridStep) && /<dt>As delivered<\/dt>/.test(read('pixel-grid-docs.html')));
  check('the note\'s third of a pixel stays in the engine for the note\'s own figures, and is offered nowhere on the page or in its documentation',
    /ce90For = \(auto: boolean, manualM: number, res: number\): number => \(auto \? \(CE90_TO_SIGMA \* res\) \/ 3 : manualM\);/.test(resolving)
    && !/0\.715 GSD/.test(read('pixel-grid-docs.html')) && !/default CE90|CE90, default|default geolocation error|by default, a third|note's default/i.test(read('pixel-grid-docs.html'))
    && !/', default'/.test(gridStep) && !/geoAuto/.test(gridStep));
  check('Sentinel-2\'s 20 m and 60 m bands take the 10 m bands\' geolocation, not a third of their own pixel',
    /export function geolocRes\(sourceId: string, res: number\): number \{\s*return sourceId\.startsWith\('s2-'\) \? Math\.min\(res, 10\) : res;/.test(sensors));
  check('a pansharpened product says so, and names the pixel an index is computed on',
    /id: 'spot', short: 'SPOT pan', provider: 'SPOT 6\/7 · pansharpened'/.test(sensors) && /id: 'skysat', short: 'SkySat pan', provider: 'SkySat · pansharpened'/.test(sensors)
    && /An index such as NDVI is computed on the colour bands, so it keeps their blur/.test(read('pixel-grid-docs.html')) && /about 1 m for SkySat, 6 m for SPOT/.test(read('pixel-grid-docs.html')));

  // One rule for "holds within the CE90", in the plots' own directions.
  check('the table, the map and the export ask one rule where the image can land',
    /export function landings\(layout: SimLayout, ce90M: number\)/.test(verdicts) && /landings\(layoutL, ce90\)/.test(rung) && /landings\(layout, geoErrM\)/.test(hook)
    && !/ce90Shifts\(/.test(hook));
  check('the landings follow the plots\' own direction, not the grid\'s',
    /export function ce90Shifts\(ce90M: number, angleDeg = 0, n = 8\)/.test(resolving) && /ce90Shifts\(ce90M, layout\.rotationDeg\)/.test(verdicts)
    && /importedLandings\(ce90M, trialAngle\(imported\), imported\.plotIds\)/.test(verdicts) && /ce90Shifts\(ce90, rotationDeg\)/.test(rung));
  check('past half a strip or a plot nothing holds, on the map and in the export as in the table',
    /hopeless: side != null && ce90M >= side \/ 2/.test(verdicts) && /robust = hopeless \? new Uint8Array\(n\)/.test(verdicts)
    && /if \(hopeless\) \{ setHeld\(\{ sim, ce90: geoErrM, mask: new Uint8Array\(sim\.mixed\.length\) \}\);/.test(hook));

  // Each satellite on its own lattice.
  check('a rung is measured where its satellite\'s pixel edges really fall',
    /export function latticePhase\(sourceId: string, res: number, epsg: number\): \[number, number\]/.test(sensors)
    && /latticePhase\(rung\.id, r, epsg\)/.test(rung) && /Math\.floor\(\(minE - bE\) \/ r\) \* r \+ bE/.test(rung)
    && /bestPhaseOffset\(pattern, r, stripWidth, spacing, threshold \/ 100, base\[0\] - pE, base\[1\] - pN, sensorL\)/.test(rung));
  check('and the map slides a pattern onto the grid it really shows',
    /base\[0\] - gridPhase\[0\], base\[1\] - gridPhase\[1\], sensor\)/.test(hook));

  // The second look (the same day): what the first fixes left or broke.
  const grid2 = read('src/pixel-grid/use-grid.ts');
  const engine2 = read('src/pixel-grid/simulate.ts');
  const turn2 = read('src/pixel-grid/imported-rotate.ts');
  const shell2 = read('src/pixel-grid/PixelGridApp.tsx');
  check('a click on a row of the table does not throw the table away: its CE90 is not a function that changes with the satellite',
    /const ce90At = useCallback\(\(res: number, id: string\): number => sourceCe90\(/.test(grid2) && /\[geoManual, geoTyped\]\);/.test(grid2)
    && /\[aoi, fieldRing, build\?\.epsg, ladderSig, threshold, gridApi\.geoManual, gridApi\.geoTyped, gridApi\.placeFor\]\);/.test(hook) && !/ladderSig, threshold, ce90At\]/.test(hook));
  check('"as delivered" is a setting of its own, read per satellite, not a figure typed for all of them',
    /usePersistentState\('geoTyped',/.test(grid2) && /export function sourceCe90\(sourceId: string, res: number, geo: GeoSetting\): number/.test(sensors)
    && /const setGeoDelivered = useCallback\(\(\) => setGeoTyped\(false\), \[setGeoTyped\]\);/.test(grid2)
    && /geoProvider: !gridApi\.geoTyped, placeFor: gridApi\.placeFor \}/.test(hook));
  check('a trial is staked, and its extent cut, on the lattice of the box it is given',
    /export function latticeOffset\(edge: number, res: number\): number/.test(engine2)
    && /const w0 = Math\.floor\(\(cx - \(nx \* res\) \/ 2 - pE\) \/ res\) \* res \+ pE;/.test(engine2)
    && /Math\.floor\(\(tE0 - reachX - pE\) \/ r\) \* r \+ pE/.test(read('src/pixel-grid/ladder.ts'))
    && /const \[pE, pN\] = latticePhase\(rung\.id, r, epsg\);/.test(rung) && !/layout\.pattern === 'block' \? \[0, 0\] : latticePhase/.test(rung));
  check('a checkerboard is searched both ways at once before one way at a time',
    /for \(let i = 0; i < CHECKER_COARSE; i\+\+\) \{\s*for \(let j = 0; j < CHECKER_COARSE; j\+\+\) \{/.test(engine2) && /let dv = search\('v', u0, v0\);\s*const du = search\('u', dv, u0\);\s*dv = search\('v', du, dv\);/.test(engine2));
  check('the placement search and the table hold an imported trial against the same landings',
    /export function importedLandings\(ce90: number, angleDeg: number, plotIds: boolean\)/.test(turn2)
    && /const lands = importedLandings\(ce90, trialAngle\(plan\), plan\.plotIds\);/.test(turn2) && /importedLandings\(ce90, fileAngle \+ turn, base\.plotIds\)/.test(turn2));
  check('a quarter turn is not a turned trial: sized like no turn, and said to keep its count in every plot',
    /const isTurned = \(deg: number\) => Math\.abs\(deg % 90\) > 1e-9;/.test(shell2) && /const offRows = \(deg: number\): boolean => Math\.abs\(deg % 90\) > 1e-9;/.test(read('src/pixel-grid/steps/SuggestDesign.tsx')));
  check('the fold names the pixel as it stands, which a tasked sensor lets one type', /source\.kind === 'custom' \? `\$\{build\?\.res \?\? pxSize\} m` : source\.resLabel/.test(step));

  // The third look: four small things.
  check('the map reads its grid\'s offset as everything else does, and off the grid built while none is drawn',
    /gridBox = renderGrid\?\.utmBounds \?\? build\?\.utmBounds \?\? null;/.test(hook) && /\[latticeOffset\(gridBox\[0\], gridRes\), latticeOffset\(gridBox\[1\], gridRes\)\]/.test(hook));
  check('strips and checkerboards are suggested on the satellite\'s own lattice',
    /const \[pE, pN\] = latticePhase\(sat\.id, r, epsg\);\s*const off = \(q: \[number, number\]\): \[number, number\] => \(pE \|\| pN \? \[q\[0\] - pE, q\[1\] - pN\] : q\);/.test(shell2)
    && /const base = off\(corner\), ring = outline && outline\.map\(off\);/.test(shell2));
  check('a sensor with no provider has no figure as delivered: none is held against it until one is typed',
    /if \(geo\.provider\) return SOURCES\.find\(s => s\.id === sourceId\)\?\.geo\?\.ce90M \?\? 0;/.test(sensors)
    && /disabled=\{!geoTyped \|\| !source\.geo\}/.test(gridStep) && /delivered=\{!geoTyped && !!source\.geo\}/.test(gridStep));

  check('an outline is its own box only with all four corners: a right-angled triangle is not',
    /function isBoxRing\(ring: Poly, \[w, s, e, n\]: LngLatBounds\): boolean/.test(seat) && /return corners === 15;/.test(seat) && /if \(isBoxRing\(fieldRing, aoi\)\) return null;/.test(seat));
}

console.log('\nU-note. the page follows the PHENET note: a spot with no pixel box, and a tasked grid that falls anywhere (2026-11-22)');
{
  const engine = read('src/pixel-grid/simulate.ts');
  const turn = read('src/pixel-grid/imported-rotate.ts');
  const sizing = read('src/pixel-grid/suggest-design.ts');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const hook = read('src/pixel-grid/use-simulation.ts');
  const sensors = read('src/pixel-grid/sensors.ts');
  const step = read('src/pixel-grid/steps/GridStep.tsx');
  // H1: the measured blur contains the detector, so nothing is added for it.
  check('every blur is read as a spot, no narrower than a pixel\'s own footprint, and only no blur at all as the pixel\'s square',
    /export const FOOTPRINT_SIGMA = 1 \/ Math\.sqrt\(12\);/.test(engine)
    && /export const spotSigma = \(sigma: number\): number => \(sigma > FOOTPRINT_SIGMA \? sigma : FOOTPRINT_SIGMA\);/.test(engine)
    && /&& sensor\.sigmaX >= 0 && sensor\.sigmaY >= 0 && \(sensor\.sigmaX > 0 \|\| sensor\.sigmaY > 0\);/.test(engine)
    && /const sx = spotSigma\(sensor\.sigmaX\) \* res, sy = spotSigma\(sensor\.sigmaY\) \* res;/.test(engine)
    && /return leanResolve\(spot, ny, nx, Math\.max\(0, nSpecies \| 0\), 0, 0, sensor\.mixThreshold, 0, 0, coverSpecies, need, verdictOnly\);/.test(engine));
  check('the dots of a pixel\'s signal and the two stand-ins that size a design follow the same rule',
    /if \(followsSpot\(sensor\)\) return spotSources\(/.test(engine) && /const vx = \(spotSigma\(sensor\.sigmaX\) \* r\) \*\* 2, vy = \(spotSigma\(sensor\.sigmaY\) \* r\) \*\* 2, box = 0;/.test(turn)
    && /const spot = followsSpot\(sensor\);\s*const along = \(start: number\) => axisShares\(start, length, res, g, sensor\.sigmaX, lo, hiU, spot\);/.test(sizing));
  // The marks of one simulation must not be met by the next: the plan is kept between them.
  check('an imported plan\'s spot marks are numbered across simulations, not from one each time',
    /const stampNo = \+\+prep\.tick;/.test(engine) && !/let stampNo = 0;/.test(engine));
  // Staking under a spot: a mesh of six a side cannot follow the count.
  check('a block trial under a spot is staked on a twenty-fourth of a pixel, by the per-axis count, and the engine confirms it against the corner snap',
    /export const SPOT_STAKE_N = 24;/.test(engine) && /const fine = spotStake\(base, origin, rotationDeg, res, sensor, w0, v0, nx, ny, snap, holdM\);/.test(engine)
    && /return keepsCount\(sensor, scoreOf\(cand\), scoreOf\(base\)\) \? \{ plan: cand, offset: fine, staked: true \} : \{ plan: base, offset: \[0, 0\], staked: true \};/.test(engine)
    && /const n = stakesBySpot\(sensor\) \? SPOT_STAKE_N : Math\.max\(1, Math\.floor\(steps\)\);/.test(sizing));
  // A tasked sensor's lattice cannot be planted against: the worst position, everywhere a position is chosen.
  check('one flag on the sensor says the lattice falls anywhere, and one comparison turns every search around',
    /anyPosition\?: boolean;/.test(engine)
    && /export const keepsCount = \(sensor: SensorParams, a: number, b: number\): boolean => \(sensor\.anyPosition \? a < b : a > b\);/.test(engine)
    && (engine.match(/keepsCount\(sensor, /g) ?? []).length >= 5 && (turn.match(/keepsCount\(sensor, /g) ?? []).length === 2
    && /if \(keepsCount\(sensor, score, best\)\)/.test(sizing));
  check('the searches kept by what they were asked are kept by that too',
    /\|\$\{sen\.anyPosition \? 1 : 0\}\|\$\{sen\.placeHeldM \?\? 0\}`;/.test(engine) && /\|\$\{sensor\.anyPosition \? 1 : 0\}`;/.test(turn) && /_\$\{anyPosition \? 1 : 0\}_\$\{placeHeldM\}`;/.test(hook));
  check('it comes from the satellite: every tasked one and a sensor of one\'s own, never a fixed grid',
    /anyPosition: gridApi\.source\.kind !== 'catalog',/.test(shell) && (shell.match(/anyPosition: sat\.anyPosition/g) ?? []).length === 2
    && /anyPosition: src\.kind !== 'catalog' \}/.test(sensors) && !/latticeKnown/.test(sensors)
    && /const sen: SensorParams = \{ sigmaX, sigmaY, mixThreshold: threshold \/ 100, anyPosition, placeHeldM \};/.test(hook)
    && /const sensor: SensorParams = \{ sigmaX, sigmaY, mixThreshold: threshold \/ 100, anyPosition, placeHeldM \};/.test(hook));
  check('an imported trial as it stands is counted at its worst shift on a tasked satellite\'s row',
    /\} else if \(plan && rung\.anyPosition\) \{[\s\S]{0,400}const \[sE, sN\] = worstShift\(plan, r, sensorL, placedCe90\(ctx, rung\.id, r\)\);\s*if \(sE \|\| sN\) plan = shiftImportedPlan\(plan, sE, sN\);/.test(read('src/pixel-grid/ladder-step.ts'))
    && /export function worstShift\(plan: ImportedPlan, r: number, sensor: SensorParams, ce90 = 0\): \[number, number\]/.test(turn));
  // The panel's "grid phase" row said it too until 2026-11-24, when that row was removed on request.
  check('and the page says so where the satellite is chosen, and no longer calls a tasked grid one\'s own',
    /which cannot be known when the trial is sown\. The designer counts the trial at the position that is worst for it\./.test(read('pixel-grid-docs.html'))
    && /const TASK = 'Commercial, tasked: the grid falls where the image does';/.test(sensors) && !/you define the grid/.test(sensors) && !/grid you define/.test(step));
}

console.log('\nU-place. what a trial is placed for is the reader\'s choice, and imported shapes are read as the page reads them (2026-11-22)');
{
  const engine = read('src/pixel-grid/simulate.ts');
  const turn = read('src/pixel-grid/imported-rotate.ts');
  const sizing = read('src/pixel-grid/suggest-design.ts');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const hook = read('src/pixel-grid/use-simulation.ts');
  const grid = read('src/pixel-grid/use-grid.ts');
  const step = read('src/pixel-grid/steps/GridStep.tsx');
  // "the user should be able to choose both options"
  check('the choice is a setting of the page, kept between visits, and "the pixels that hold" unless the reader says otherwise',
    /usePersistentState<'pure' \| 'held'>\('placeFor', 'held', \(v\): v is 'pure' \| 'held' => v === 'pure' \|\| v === 'held'\)/.test(grid)
    && /placeHeldM: placeFor === 'held' \? geoErrM : 0,/.test(grid));
  check('two buttons in the Satellite fold set it, and they mean nothing with no geolocation error',
    /\(\[\['held', 'pixels that hold'\], \['pure', 'pure pixels'\]\] as const\)\.map\(\(\[k, label\]\) => \(\s*<button key=\{k\} type="button" onClick=\{\(\) => setPlaceFor\(k\)\} disabled=\{!\(geoErrM > 0\)\}/.test(step)
    && /Place the trial for/.test(step));
  check('one figure on the sensor carries it to every search, and the engine reads nothing of it',
    /placeHeldM\?: number;/.test(engine) && /export function placedFor\(sensor: SensorParams, shortSideM: number\): number/.test(engine)
    && /return held \* HELD_FIRST \+ pure;/.test(engine) && (engine.match(/placedFor\(sensor, /g) ?? []).length === 2
    && /const holdM = placedFor\(sensor, Math\.min\(length, width\)\);/.test(sizing)
    && /const count = holdM > 0 \? heldPixels\(candidate, r, sensor, holdM\) : purePixels\(candidate, r, sensor, extent\);/.test(turn));
  check('the map, the table and the suggestions are all told: the selected satellite\'s CE90 on the map, each rung\'s own in the table',
    /placeHeldM: gridApi\.placeHeldM,/.test(shell) && (shell.match(/const placeHeldM = gridApi\.placeFor === 'held' \? Math\.round\(gridApi\.ce90At\(r, sat\.id\) \* 100\) \/ 100 : 0;/g) ?? []).length === 2
    && /placeFor: gridApi\.placeFor, pageGeo: \{ auto: false, manualM: gridApi\.geoManual, provider: !gridApi\.geoTyped \},/.test(shell)
    && /placeHeldM: number;/.test(hook));
  // Imported shapes: the even-odd rule, the later plot wins, and no pixel past the index.
  check('a plot\'s rings are signed by what they enclose, not by the way they wind, and shared ground goes to the later plot',
    /function ringSigns\(rings: \[number, number\]\[\]\[\]\): Float64Array/.test(engine) && /total \+= sign\[q\] \* Math\.abs\(own\);/.test(engine)
    && /function sharedGround\(plots: SpotPlot\[\], bins: number\[\]\[\]\): Uint8Array \| null/.test(engine)
    && /if \(pl\.less && w > SPOT_DUST\) for \(const cut of pl\.less\) w \+= cut\.w \* spotInRing\(cut\.ring, E, N, sx, sy\);/.test(engine)
    && /if \(rough && rough\[id\]\) \{ tangled = true; break; \}/.test(engine) && /spotByPoints\(imported, E, N, sx, sy, add\);/.test(engine));
  check('the index of plots covers the whole trial, and a pixel never looks past its last cell',
    /Math\.sqrt\(area \/ Math\.max\(1, plots\.length\)\) \* 1\.5, \(b2 - b0\) \/ 512, \(b3 - b1\) \/ 512\);/.test(engine)
    && /const i0 = Math\.min\(gx - 1, Math\.max\(0, Math\.floor\(\(E - rx - e0\) \/ cell\)\)\)/.test(engine));
  check('a trial at an angle is counted at its worst position too, on a lattice that falls anywhere',
    /const snap = place\.snap && place\.snap > 0 \? place\.snap : sensor\.anyPosition && res > 0 \? res : 0;/.test(engine));
}

console.log('\nU-speed. the shortcuts taken for speed on 2026-11-22 are still where they were put');
{
  // Each of these was measured against the build before it, figure by figure
  // (the engine suite's section H43 keeps the comparisons that can be kept).
  // What is pinned here is that the fast path is still taken, and still
  // guarded by the condition that makes it the same answer.
  const engine = read('src/pixel-grid/simulate.ts');
  const turn = read('src/pixel-grid/imported-rotate.ts');
  const stats = read('src/pixel-grid/resolving.ts');
  const rung = read('src/pixel-grid/ladder-step.ts');
  const geom = read('src/pixel-grid/geometry.ts');
  const size = read('src/pixel-grid/plot-size.ts');
  const hook = read('src/pixel-grid/use-simulation.ts');
  const grid = read('src/pixel-grid/use-grid.ts');
  const layers = read('src/pixel-grid/map-layers.tsx');
  const util = read('src/pixel-grid/util.ts');
  check('the placement search counts a rectangle in its own frame, the general test kept for every other shape and for comparison',
    /const rects = plain \? null : scanRectsOf\(base\);/.test(turn) && /const hasCore = thr <= 1 && cALo <= cAHi && cBLo <= cBHi;/.test(turn)
    && /export function shiftCounts\(/.test(turn) && /if \(d2 < edges\[o \+ 6\]\) return false;/.test(turn));
  check('the normal law says 1 past 8.3 sigmas, and a band leaves out a far side that cannot change it by a bit',
    /if \(z >= 8\.3\) return 1;/.test(size) && /return zl <= -8\.5 && zh >= -1 \? up : up - normCdf\(zl\);/.test(engine)
    && /const out = zl <= -8\.5 && zh >= -1 \? up : up - \(lo === chainEdge \? chainValue : normCdf\(zl\)\);/.test(engine));
  check('an imported trial\'s pixels share their list of plots along a row, and the footprint\'s share is a closed form where one side or a square corner is near',
    /if \(i0 !== seenI0 \|\| i1 !== seenI1\) \{/.test(engine) && /else if \(round && near === 1 && sides\.length <= 80\) inTrial = normCdf\(d1 \/ sx\);/.test(engine)
    && /if \(w >= 1 && !pl\.less\) \{ whole = true; break; \}/.test(engine) && /let cap = asked \* 3 \+ 64;/.test(engine));
  check('with no window a pixel is classified from its own pairs alone',
    /if \(windowX === 0 && windowY === 0 && offX === 0 && offY === 0\) \{/.test(engine) && /if \(p1 - p0 === 1 && pairSlot\[p0\] < 256\) \{/.test(engine));
  check('a layout at an angle writes its shares into lists it keeps, and plots that touch share an edge\'s value',
    /const nU = alongU\(uOf\(E, N\), uBuf\), nV = alongV\(vOf\(E, N\), vBuf\); combine\(uBuf, nU, vBuf, nV\);/.test(engine)
    && /out\[m\+\+\] = chainBand\(a, a \+ p\.design\.plotWidth, v, sv\);/.test(engine));
  check('the contrast score comes from a Cholesky factor, the eigenvalues only when something may have collapsed',
    /if \(sum > 0 && sum \* trace < 1e9\) return \{ nEff: D \/ sum, dead: false, total \};/.test(stats)
    && /const stop = Math\.max\(1e-30, 1e-26 \* diag2\);/.test(stats) && /CH\[i \* D \+ p\] = \(run - \(p \+ 1\) \* v\) \* scale\[p\];/.test(stats)
    && /if \(!\(lmax > 0\) \|\| values\.some\(v => v <= 1e-9 \* lmax\)\) return \{ nEff: 0, dead: true, total \};/.test(stats));
  check('a row of the table simulates the pixels it keeps and no others, and a landing moves the pixels, not the plan',
    /const all = fieldShares\(box, \[ox, oy\], layoutL, sensorL, kept\);/.test(rung)
    && /verdictAt\(layoutL, \[ox, oy\], sensorL, need, \{ res: r, utmBounds: \[e0 \+ lands\[q\]\[0\], n0 \+ lands\[q\]\[1\], e1 \+ lands\[q\]\[0\], n1 \+ lands\[q\]\[1\]\] \} as unknown as S2Grid\)/.test(rung)
    && /utmBounds: \[w \+ dx, s \+ dy, e \+ dx, n \+ dy\]/.test(read('src/pixel-grid/pixel-verdicts.ts'))
    && /utmBounds: \[e0 \+ lands\[s\]\[0\], n0 \+ lands\[s\]\[1\], e1 \+ lands\[s\]\[0\], n1 \+ lands\[s\]\[1\]\]/.test(turn)
    && /const alone = followsSpot\(sensor\) \|\| \(\(sensor\.offX \?\? 0\) === 0 && \(sensor\.offY \?\? 0\) === 0\);/.test(engine));
  check('a pixel clear of every side of a convex outline is in or out without a clip, a millionth of a pixel to spare',
    /const clear = 1e-6 \* size;/.test(geom) && /if \(within\) return true;/.test(geom) && /const part = clipPolygon\(ring, \[\[e0, n0\], \[e1, n0\], \[e1, n1\], \[e0, n1\]\]\);/.test(geom));
  // The page itself.
  check('a pixel\'s identity is the ladder\'s own, so no worker and no first script carries the matrix library for it',
    /export const pixelId = \(col: number, row: number\): number =>/.test(read('src/pixel-grid/ladder-rung.ts')) && /export \{ pixelId \} from '\.\/ladder-rung';/.test(read('src/pixel-grid/pca-field.ts'))
    && /import \{ pixelId \} from '\.\/ladder-rung';/.test(rung) && /import \{ pixelId \} from '\.\/ladder-rung';/.test(hook)
    && /const PcaSweep = lazy\(\(\) => import\('\.\.\/PcaSweep'\)\);/.test(read('src/pixel-grid/steps/PcaStep.tsx')));
  check('picking a satellite sets its blur and pixel in the same update, so the field is simulated once for it',
    /const setSourceId = useCallback\(\(next: string\) => \{/.test(grid) && /if \(src && sigmaSource\.current !== next\) \{ sigmaSource\.current = next; setSigmaX\(src\.psf\); setSigmaY\(src\.psf\); \}/.test(grid)
    && /setSourceIdOnly\(next\);/.test(grid));
  check('a pan or a zoom does not redraw a trial, and a zoom is reported once',
    /const usesExtent = layout\.pattern !== 'imported' && !\(layout\.pattern === 'block' && layout\.block\) && !\(clipPoly && clipPoly\.length >= 3\);/.test(layers)
    && /\[map, usesExtent \? extent\[0\] : 0, usesExtent \? extent\[1\] : 0,/.test(layers) && /useMapEvents\(\{ moveend: \(\) => emit\(map\) \}\);/.test(layers));
  check('a pixel\'s colour is blended from channels read once, and the long rows are asked for first',
    /const c = rgbOf\(colors\[i % colors\.length\]\);/.test(util) && /return `#\$\{hex2\(r \/ d\)\}\$\{hex2\(g \/ d\)\}\$\{hex2\(b \/ d\)\}`;/.test(util)
    && /const order = jobs\.map\(\(_, q\) => q\)\.sort\(\(x, y\) => jobs\[y\]\[2\] - jobs\[x\]\[2\] \|\| x - y\);/.test(hook));
}

// "remove all long text like this [...] and create a documentation page that
// reference all of this", then "dont put links just one doc link is enough.
// remove all additional info" whose place is in the documentation (2026-11-22).
// The panel is controls and figures. It explains nothing: no popover, no info
// dot, no caption, no link but the header's one to the documentation page.
console.log('\nU-docs. the panel explains nothing, and a documentation page says it all (2026-11-22)');
{
  const docs = read('pixel-grid-docs.html');
  const ui = read('src/pixel-grid/ui.tsx');
  const vite = read('vite.config.ts');
  const shell = read('src/pixel-grid/PixelGridApp.tsx');
  const ids = [...docs.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  const PANEL = ['steps/AreaStep.tsx', 'steps/GridStep.tsx', 'steps/SimStep.tsx', 'steps/PcaStep.tsx', 'steps/PlotSize.tsx', 'steps/SuggestDesign.tsx', 'steps/ImportPanel.tsx',
    'steps/AttributeTable.tsx', 'steps/controls.tsx', 'steps/SeasonChart.tsx', 'ResTable.tsx', 'PcaSweep.tsx', 'PcaSimVisual.tsx', 'PcaScatterCanvas.tsx', 'FieldMap.tsx', 'ui.tsx']
    .map(f => [f, read(`src/pixel-grid/${f}`)]);
  check('the documentation is a page of its own, with no script, published wherever the designer is',
    !/<script/.test(docs) && !/\son[a-z]+=/.test(docs) && !/<link /.test(docs) && !/fonts\.g/.test(docs) && /<title>Pixel Grid Designer: documentation<\/title>/.test(docs)
    && (vite.match(/pixelGridDocs: path\.resolve\(__dirname, 'pixel-grid-docs\.html'\)/g) || []).length === 2
    && /href="\.\/pixel-grid\.html"/.test(docs));
  check('it has its sections, each named once, and every entry of its contents leads to one',
    ids.length >= 22 && new Set(ids).size === ids.length && [...docs.matchAll(/href="#([^"]+)"/g)].every(m => ids.includes(m[1])));
  // "add illustrations and a case study as example" (2026-11-22). Drawn and worked out by scripts/docs-figures.mjs
  // from the engine; the engine suite holds the page against what that script builds.
  {
    const gen = [...docs.matchAll(/<!-- gen:([a-zA-Z0-9]+) -->([\s\S]*?)<!-- \/gen:\1 -->/g)];
    check('it is illustrated: a figure in each part of the model, of the satellites and of the designs',
      ['spot', 'plot', 'sigmas', 'hold', 'sats', 'position', 'designs'].every(n => gen.some(g => g[1] === n && /^<figure class="fig"/.test(g[2]) && /<\/svg><figcaption>/.test(g[2])))
      && ['pixel-model', 'purity', 'geolocation', 'hold', 'satellites', 'grid-position', 'designs'].every(id => new RegExp(`<section id="${id}">[\\s\\S]*?<figure class="fig"[\\s\\S]*?</section>`).test(docs)));
    // "there are not enough illustrations. every menu every concept should be illustrated. also make an
    // examples section where you showcase multiple things" (2026-11-22).
    const ex = gen.find(g => g[1] === 'example')?.[2] ?? '';
    // Four since 2026-11-25: a trial that exists, then what is fixed: the field, the satellite, or both.
    check('it has an Examples section of four worked cases, each listed in the contents, the Sentinel-2 one with its steps, tables and figure',
      /<section id="examples">\s*<h2 class="t">Examples<\/h2>/.test(docs)
      && ['ex-file', 'ex-fit', 'ex-varieties', 'ex-reps'].every(id => new RegExp(`<h3 id="${id}">`).test(docs) && new RegExp(`<a class="item" href="#${id}">`).test(docs))
      && ['exFile', 'exFit', 'exReps'].every(n => (gen.find(g => g[1] === n)?.[2] ?? '').length > 500)
      && (ex.match(/<h4>/g) || []).length >= 6 && (ex.match(/<table/g) || []).length === 2 && /<figure class="fig"/.test(ex) && !/What the example shows|<h4>Summary<\/h4>/.test(ex));
    // "align the designer with the new note" (2026-11-24): a blur saved at a figure the note has since measured
    // again is replaced once on load, as the old two-decimal figures were; a blur typed is left.
    {
      const grid = read('src/pixel-grid/use-grid.ts');
      check('a saved blur at a superseded measured figure (WorldView-2 1.9 m, PlanetScope 9.7 and 11.8 m) becomes the new one, once',
        /const SUPERSEDED_FWHM: Record<string, number\[\]> = \{ wv: \[1\.9\], planet: \[9\.7, 11\.8\] \};/.test(grid)
        && /if \(source\.psfMeasured && isOld\(sigmaX\) && isOld\(sigmaY\)\) \{ setSigmaX\(exact\); setSigmaY\(exact\); \}/.test(grid)
        && /const v = f \/ 2\.3548 \/ source\.res;/.test(grid) && /const measured = \(fwhmM: number, res: number\): number => fwhmM \/ FWHM_PER_SIGMA \/ res;/.test(read('src/pixel-grid/sensors.ts')));
      check('the FWHM is written to the centimetre, trailing zeros dropped: the note\'s 11.66 m as 11.66, 14 m as 14',
        /const one = \(v: number\) => String\(\+v\.toFixed\(2\)\);/.test(read('src/pixel-grid/steps/GridStep.tsx')));
    }
    // "for each example add a button open this example and it opens the example in the app with these exact
    // settings" (2026-11-23): a plain link, since the page has no script, to the designer on that example.
    {
      const exSrc = read('src/pixel-grid/examples.ts'), persist = read('src/pixel-grid/persist.ts');
      const ids = [...exSrc.matchAll(/\{ id: '([a-z]+)', seed: \{/g)].map(m => m[1]);
      check('every example has an "Open this example" link to the designer on that example, and no other example is linked',
        ids.join() === 'file,fit,varieties,reps'
        && ids.every(id => new RegExp(`<h3 id="ex-${id}">[^\\n]*</h3>\\s*<p><a class="example" href="\\./pixel-grid\\.html\\?example=${id}" target="_blank" rel="noopener noreferrer">Open this example</a></p>`).test(docs))
        && (docs.match(/\?example=/g) || []).length === ids.length);
      check('the page opens an example before it is drawn, in a store of its own',
        /const example = exampleFromSearch\(window\.location\.search\);\s*if \(example\) openExampleStore\(example\.id, example\.seed\);\s*createRoot\(/.test(read('src/pixel-grid/main.tsx'))
        && /PREFIX = `pgrid\.ex\.\$\{id\}\.`;/.test(persist) && !/from '\.\/examples'/.test(persist)
        && /DOC_EXAMPLES\.find\(e => e\.id === id\) \?\? null/.test(exSrc));
      {
        // Tried on a copy of the module of its own, so that the store it switches to is not the other checks'.
        const copy = path.join(BUILD, 'src/pixel-grid/persist-example.mjs');
        fs.copyFileSync(path.join(BUILD, 'src/pixel-grid/persist.mjs'), copy);
        const px = await import(copy);
        const mine = store(); use(mine);
        px.writeSaved('threshold', 77); px.writeSaved('sourceId', 'pleiades');
        px.openExampleStore('strict', { threshold: 95, sourceId: 's2-10' });
        const opened = px.readSaved('threshold', () => true) === 95 && px.readSaved('sourceId', () => true) === 's2-10';
        px.writeSaved('threshold', 60); px.writeSaved('extra', 1);
        px.openExampleStore('strict', { threshold: 95, sourceId: 's2-10' });
        check('an example starts from its own settings every time, and leaves the visitor\'s own where they were',
          opened && px.readSaved('threshold', () => true) === 95 && px.readSaved('extra', () => true) === undefined
          && mine.getItem('pgrid.v1.threshold') === '77' && mine.getItem('pgrid.v1.sourceId') === '"pleiades"' && mine.getItem('pgrid.ex.strict.threshold') === '95');
        use(store());
      }
      // What a link opens is what its example is computed with: the generator stops otherwise.
      check('and the generator holds each link against what its example is computed with',
        (read('scripts/docs-figures.mjs').match(/need\(opensOn\('(file|fit|varieties|reps)'/g) || []).length === 4
        && /same\(seedOf\('file'\)\.importedDesign, design\)/.test(read('scripts/docs-figures.mjs')));
    }
    // A section with no picture is a section someone has to read: every one but the list of sources has at least one.
    // The questions answer in words (2026-11-25, the page rewritten as a usage guide), and the sources are a list.
    const bare = [...docs.matchAll(/<section id="([^"]+)">([\s\S]*?)<\/section>/g)].filter(m => m[1] !== 'sources' && m[1] !== 'faq' && !/<figure class="(fig|shot)"/.test(m[2])).map(m => m[1]);
    check(`every section is illustrated${bare.length ? `: not ${bare.join(', ')}` : ''}`, bare.length === 0);
    check('with drawings of the ideas and pictures of the menus, by the dozen',
      // 31 since the examples became four (2026-11-25): the strips example's drawing went with it.
      (docs.match(/<figure class="fig"/g) || []).length >= 31 && (docs.match(/<figure class="shot"/g) || []).length >= 24
      && /figure\.shot img \{ display: block; max-width: 100%; height: auto;/.test(docs) && (docs.match(/<img /g) || []).every(() => true)
      && [...docs.matchAll(/<img ([^>]*)>/g)].every(m => /src="\.\/docs-img\/[a-z-]+\.svg"/.test(m[1]) && /alt="[^"]+"/.test(m[1]) && /width="\d+" height="\d+"/.test(m[1]) && /loading="lazy"/.test(m[1])));
    // Both ways round: no picture on the page that the folder does not hold, at the size the page gives it.
    {
      const sizes = JSON.parse(read('docs-img/shots.json'));
      const lost = [...docs.matchAll(/<img src="\.\/docs-img\/([a-z-]+)\.svg"[^>]* width="(\d+)" height="(\d+)"/g)].filter(m => !sizes[m[1]] || sizes[m[1]].w !== +m[2] || sizes[m[1]].h !== +m[3] || !fs.existsSync(path.resolve(ROOT, 'docs-img', `${m[1]}.svg`))).map(m => m[1]);
      check(`every picture the page names is in the folder, at the size the page gives it${lost.length ? `: not ${lost.join(', ')}` : ''}`, lost.length === 0);
    }
    check('the pictures are taken in English, whatever the computer that takes them', /locale: 'en-US'/.test(read('scripts/docs-screenshots.mjs')));
    // "make a version of the doc with much less information about the hypothesis [...] just the features of
    // the app, how to use them, but not a lot of theory" (2026-12-07): a short guide beside the documentation.
    {
      const guide = read('pixel-grid-guide.html');
      const gids = [...guide.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
      const sizes = JSON.parse(read('docs-img/shots.json'));
      const imgs = [...guide.matchAll(/<img src="\.\/docs-img\/([a-z-]+)\.svg"[^>]* width="(\d+)" height="(\d+)"/g)];
      // The worked examples are the documentation's (held by the engine suite); the rest is the guide's own text.
      const prose = guide.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<section id="examples">[\s\S]*?<\/section>/, '').replace(/<!--[\s\S]*?-->/g, '');
      // "remove the full documentation link" (2026-12-07): the guide stands alone.
      check('a quick guide with no script, published with the designer, linking back to it and not to the full documentation',
        !/<script/.test(guide) && !/\son[a-z]+=/.test(guide) && !/<link /.test(guide) && /<title>Pixel Grid Designer: quick guide<\/title>/.test(guide)
        && (vite.match(/pixelGridGuide: path\.resolve\(__dirname, 'pixel-grid-guide\.html'\)/g) || []).length === 2
        && /href="\.\/pixel-grid\.html"/.test(guide) && !/pixel-grid-docs\.html"/.test(guide)
        && new Set(gids).size === gids.length && [...guide.matchAll(/href="#([^"]+)"/g)].every(m => gids.includes(m[1])));
      check('it shows the panel: a picture in every section but the examples, the documentation\'s own at their sizes',
        [...guide.matchAll(/<section id="([^"]+)">([\s\S]*?)<\/section>/g)].every(m => m[1] === 'examples' || /<figure class="shot"/.test(m[2]))
        && imgs.length >= 14 && imgs.length === (guide.match(/<img /g) || []).length
        && imgs.every(m => sizes[m[1]] && sizes[m[1]].w === +m[2] && sizes[m[1]].h === +m[3] && fs.existsSync(path.resolve(ROOT, 'docs-img', `${m[1]}.svg`))));
      check('and no theory: no formula, no source, no drawing of the model, no em dash',
        !/<sub>|<figure class="fig"|class="ref"|√|2\.146|FWHM|\u2014/.test(prose) && !/\u2014/.test(guide));
      // "keep the extensive development of the examples" (2026-12-07): the four, in full, each with its link.
      check('the four worked examples in full, each listed in the contents with its "Open this example" link',
        ['file', 'fit', 'varieties', 'reps'].every(id => new RegExp(`<h3 id="ex-${id}">[^\\n]*</h3>\\s*<p><a class="example" href="\\./pixel-grid\\.html\\?example=${id}" target="_blank" rel="noopener noreferrer">Open this example</a></p>`).test(guide)
          && guide.includes(`<a class="item sub" href="#ex-${id}">`))
        && ['exFile', 'exFit', 'example', 'exReps'].every(n => new RegExp(`<!-- gen:${n} -->[\\s\\S]{500,}<!-- /gen:${n} -->`).test(guide))
        && (guide.match(/\?example=/g) || []).length === 4);
    }
    check('the pictures are taken by a script of the project, from the designer as it is built',
      /execFileSync\('npx', \['vite', 'build'/.test(read('scripts/docs-screenshots.mjs')) && /ctx\.route\(u => !u\.href\.startsWith\(origin\), r => r\.abort\(\)\)/.test(read('scripts/docs-screenshots.mjs'))
      && !/\/Users\//.test(read('scripts/docs-screenshots.mjs')) && !/\/Users\//.test(read('scripts/docs-figures.mjs')));
    check('the hard ceiling is given with its own z, the two-sided one, and not the z of the closed form',
      /GSD = L \/ \(2 c z<sub>c<\/sub>\)/.test(docs) && /z<sub>c<\/sub> = Q⁻¹\(\(1 − √\(1 − ε\)\) \/ 2\)/.test(docs)
      && /const z = -probit\(\(1 - Math\.sqrt\(threshold\)\) \/ 2\);/.test(read('src/pixel-grid/note-model.ts')));
    check('what the page says of the staking, of an imported trial and of the dots is what the code does',
      /is tested at 24 positions per side \(up to 6 when the blur is 0 or the purity 50 %\)\. At another angle/.test(docs) && /export const SPOT_STAKE_N = 24;/.test(read('src/pixel-grid/simulate.ts')) && /const PHASE_MAX_N = 6;/.test(read('src/pixel-grid/simulate.ts'))
      && /with more than 253 plots it is also tried on a second ring of eight, at half the CE90\./.test(docs) && /\[\.\.\.lands, \.\.\.ce90Shifts\(ce90 \/ 2, angleDeg \+ 22\.5\)\]/.test(read('src/pixel-grid/imported-rotate.ts'))
      && /Green dots fall on the plot the pixel belongs to/.test(docs) && /\(they are not the crop colours\)/.test(docs) && !/in the colour of the ground it lands on/.test(docs)
      && !/only the counts compare/.test(docs) && /its fonts \(Google Fonts\)/.test(docs));
    check('the figures are drawn with the page\'s own colours, so that they print', /svg \.grid \{ stroke: var\(--grid\)/.test(docs) && (docs.match(/--grid: /g) || []).length === 2);
  }
  check('the header links to it, in a tab of its own, by a path relative to the page',
    /<a href=\{DOCS_PAGE\} target="_blank" rel="noopener noreferrer"[^>]*>\s*Docs\s*<\/a>/.test(shell.replace(/\s+className="[^"]*"/g, ''))
    // The quick guide since 2026-12-07, the full documentation one link further.
    && /export const DOCS_PAGE = '\.\/pixel-grid-guide\.html';/.test(read('src/pixel-grid/docs.ts')));
  // One link, and it is the header's.
  const linked = PANEL.filter(([, src]) => /<a\s/.test(src) || /DOCS_PAGE|pixel-grid-docs|pixel-grid-guide/.test(src)).map(([f]) => f);
  check(`and that is the only link of the panel${linked.length ? `: also in ${linked.join(', ')}` : ''}`,
    linked.length === 0 && (shell.match(/DOCS_PAGE/g) || []).length === 2);
  const explaining = PANEL.filter(([, src]) => /\bExplain\b|InfoDot|DocChip|\bhint=|\btip=/.test(src)).map(([f]) => f);
  check(`no popover, no info dot and no hint anywhere on it${explaining.length ? `: still in ${explaining.join(', ')}` : ''}`,
    explaining.length === 0 && !/export function Explain|export const InfoDot|export function DocChip/.test(ui));
  check('nothing stands under the satellite picker, and no term is underlined as if it opened',
    !/source\.warn/.test(read('src/pixel-grid/steps/GridStep.tsx')) && !/Tasked:/.test(read('src/pixel-grid/steps/GridStep.tsx'))
    // The dotted line under a term said "hover me". (A text button and the attribute table's column heads keep theirs: they are clicked.)
    && PANEL.every(([, src]) => !/decoration-neutral-700 decoration-dotted/.test(src)));
  // What a button's own title may hold: what a click does, a reason it is off, a row's figures. Not a paragraph.
  const WORDS = 40;
  const long = [];
  for (const [f, src] of PANEL) {
    for (const m of src.matchAll(/\btitle[=:]\s*(?:"([^"]*)"|\{"([^"]*)"\}|'((?:[^'\\]|\\.)*)'|\{'((?:[^'\\]|\\.)*)'\})/g)) {
      const body = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim();
      const n = body.split(/\s+/).filter(Boolean).length;
      if (n > WORDS) long.push(`${f}: ${n} words: ${body.slice(0, 60)}`);
    }
  }
  check(`no button's title runs past ${WORDS} words${long.length ? `: ${long.join(' | ')}` : ''}`, long.length === 0);
  check('the documentation keeps to the page\'s own rule on dashes', !/\u2014/.test(docs) && !/\u2014/.test(read('src/pixel-grid/docs.ts')));
}

console.log(bad ? `\n${bad} UI-CONTRACT CHECK(S) FAILED` : '\nALL UI-CONTRACT CHECKS PASSED');
process.exit(bad ? 1 : 0);

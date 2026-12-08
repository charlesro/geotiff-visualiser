import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clusterBySpecies, SpeciesClustering } from '../lib/species-clusters';
import { fieldCurves, PixelExtraction } from '../lib/pixels';
import { pickKey, remapExcludedDays, remapSeasonPicks, SeasonPicks, GrowingSeasonResult, seasonFromPicks } from '../lib/phenology';
import { loadCropCalendars } from '../lib/crop-calendars';
import type { SceneCandidate } from '../lib/fetch-series';
import { KEEP_TOP_DEFAULT } from '../components/cluster/model';
import { PCA_SCOPE_ALL, parsePcaScope } from '../components/steps/PcaStep';
import { Cascade, STAGE, errorMessage } from './workflow';
import type { SeriesState } from './useSeries';
import type { PixelsState } from './usePixels';

/**
 * Step 4: growth scenarios. Fields of each species are clustered by the mean
 * curve of their pure pixels; the user marks each scenario's growing season on
 * its curve, and the season built from those marks can restrict the PCA.
 * The scenario the PCA runs on lives here too: it is indexed by cluster.
 */
export function useScenarios(cascade: Cascade, extraction: PixelExtraction | null, series: SeriesState, pixels: PixelsState) {
  const [clustering, setClustering] = useState<SpeciesClustering | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Keep only the N most-represented scenarios per species. k is generous so
   *  sowing dates separate finely; the small outlier scenarios are then dropped. */
  const [topScenarios, setTopScenarios] = useState<number>(KEEP_TOP_DEFAULT);
  /** The season marked by the user on each scenario's curve (day indices). */
  const [seasonPicks, setSeasonPicks] = useState<SeasonPicks>({});
  /** Acquisition days dropped from a scenario's fit (a cloudy or snowy date). */
  const [excludedDays, setExcludedDays] = useState<Record<string, number[]>>({});
  const [season, setSeason] = useState<GrowingSeasonResult | null>(null);
  const [seasonBusy, setSeasonBusy] = useState(false);
  const [seasonError, setSeasonError] = useState<string | null>(null);
  /** The PCA keeps only the growing season; the fetch stays whole-year. */
  const [seasonOnly, setSeasonOnly] = useState(false);
  const [pcaScope, setPcaScope] = useState<string>(PCA_SCOPE_ALL);

  // "Keep top N" is typed digit by digit (3 -> 10 passes through 1), so the
  // season and the scope clamp follow a settled value; the charts use the live one.
  const [settledTop, setSettledTop] = useState(topScenarios);
  useEffect(() => {
    const id = setTimeout(() => setSettledTop(topScenarios), 250);
    return () => clearTimeout(id);
  }, [topScenarios]);

  /** Newest season run wins; the ref holds the inputs the published season reflects. */
  const seasonRunId = useRef(0);
  const seasonInputsRef = useRef<string | null>(null);

  /** Everything derived from one clustering: meaningless once it changes. */
  const resetDerived = useCallback(() => {
    setSeasonPicks({});
    setExcludedDays({});
    seasonRunId.current++; // a run in flight must not publish after the reset
    seasonInputsRef.current = null;
    setSeason(null);
    setSeasonOnly(false);
    setSeasonError(null);
    setSeasonBusy(false);
    setTopScenarios(KEEP_TOP_DEFAULT);
    setSettledTop(KEEP_TOP_DEFAULT);
    setPcaScope(PCA_SCOPE_ALL);
  }, []);

  const clear = useCallback(() => {
    setClustering(null);
    setError(null);
    resetDerived();
  }, [resetDerived]);
  cascade.register('scenarios', STAGE.scenarios, clear);

  const run = useCallback(
    async (k: number) => {
      if (!extraction) return;
      setBusy(true);
      setError(null);
      try {
        await new Promise(r => setTimeout(r, 30)); // let the spinner paint
        setClustering(clusterBySpecies(fieldCurves(extraction), k));
        resetDerived();
      } catch (e) {
        setClustering(null);
        setError(errorMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [extraction, resetDerived]
  );

  const toggleExcluded = useCallback((species: string, cluster: number, day: number) => {
    setExcludedDays(prev => {
      const key = pickKey(species, cluster);
      const cur = prev[key] ?? [];
      return { ...prev, [key]: cur.includes(day) ? cur.filter(d => d !== day) : [...cur, day] };
    });
  }, []);

  const setPick = useCallback((species: string, cluster: number, pick: { start: number; end: number } | null) => {
    setSeasonPicks(prev => {
      const key = pickKey(species, cluster);
      if (!pick) {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      const start = Math.min(pick.start, pick.end);
      const end = Math.max(pick.start, pick.end);
      if (prev[key]?.start === start && prev[key]?.end === end) return prev;
      return { ...prev, [key]: { start, end } };
    });
  }, []);

  /**
   * Everything the season depends on. `createdAt` stands for the clustering:
   * an insert re-clusters over a longer series, and the season has to follow.
   */
  const seasonInputs = `${clustering?.createdAt ?? 0}|${settledTop}|${JSON.stringify(seasonPicks)}`;

  /** The single place that writes the season. `arm` also turns the PCA restriction on. */
  const publishSeason = useCallback(
    async (arm: boolean) => {
      if (!clustering) {
        setSeasonError('Cluster the fields first (step 4): the season is marked on each scenario’s growth curve.');
        return;
      }
      const runId = ++seasonRunId.current;
      const launchedWith = seasonInputs;
      setSeasonBusy(true);
      try {
        // The calendars only annotate the scenarios; the season stands without them.
        const calendars = await loadCropCalendars().catch(() => undefined);
        const result = seasonFromPicks(clustering, seasonPicks, { maxPerSpecies: settledTop, calendars });
        if (runId !== seasonRunId.current) return;
        seasonInputsRef.current = launchedWith;
        setSeason(result);
        if (result.window) {
          if (arm) setSeasonOnly(true);
          setSeasonError(null);
        } else {
          setSeasonOnly(false);
          setSeasonError(result.note || 'No shared growing window across the selected crops.');
        }
      } catch (e) {
        if (runId === seasonRunId.current) setSeasonError(errorMessage(e));
      } finally {
        if (runId === seasonRunId.current) setSeasonBusy(false);
      }
    },
    [clustering, seasonPicks, settledTop, seasonInputs]
  );

  // Keep a season in step with its inputs; the first mark creates it.
  const hasPicks = Object.keys(seasonPicks).length > 0;
  useEffect(() => {
    if (!season && !hasPicks) return;
    if (seasonInputsRef.current === seasonInputs) return;
    void publishSeason(false);
  }, [season, hasPicks, seasonInputs, publishSeason]);

  /** The PCA's season restriction; the first switch-on reads the season. */
  const toggleSeasonOnly = useCallback(
    async (on: boolean) => {
      setSeasonError(null);
      if (!on) setSeasonOnly(false);
      else if (season?.window) setSeasonOnly(true);
      else await publishSeason(true);
    },
    [season, publishSeason]
  );

  // A scenario dropped by "keep top N" must not stay the PCA scope. The cleared
  // scope is remembered and put back once N is wide enough again.
  const shelvedScope = useRef<string | null>(null);
  useEffect(() => {
    const scoped = parsePcaScope(pcaScope);
    if (scoped && scoped.cluster >= settledTop) {
      shelvedScope.current = pcaScope;
      setPcaScope(PCA_SCOPE_ALL);
      return;
    }
    if (pcaScope !== PCA_SCOPE_ALL) {
      shelvedScope.current = null;
      return;
    }
    const shelved = shelvedScope.current ? parsePcaScope(shelvedScope.current) : null;
    if (shelved && shelved.cluster < settledTop) {
      setPcaScope(shelvedScope.current!);
      shelvedScope.current = null;
    }
  }, [pcaScope, settledTop]);

  /** Field key → scenario index for the map, without the scenarios "keep top N" dropped. */
  const assignment = useMemo(() => {
    if (!clustering) return null;
    const m = new Map<string, number>();
    for (const group of clustering.groups) {
      for (const f of group.fields) if (f.cluster < settledTop) m.set(f.key, f.cluster);
    }
    return m;
  }, [clustering, settledTop]);

  // The clustering the marks refer to when an insert commits (the user can keep
  // marking while the scenes download).
  const clusteringRef = useRef(clustering);
  clusteringRef.current = clustering;

  /**
   * Insert scenes and redo the pixels and the clustering over the longer series.
   * The marks and the dropped days follow by field membership (k-means renumbers
   * scenarios by size, and an earlier date moves the day axis); one whose
   * scenario dissolved is dropped. The PCA was read from the shorter series.
   */
  const insertScenes = useCallback(
    (chosen: SceneCandidate[]) =>
      series.insert(chosen, async (merged, op, say) => {
        say('Re-extracting pixels…');
        const re = await pixels.reextract(merged, () => op.cancelled);
        if (!re) return () => {};
        const k = clusteringRef.current?.k;
        let nextC: SpeciesClustering | null = null;
        if (k) {
          say('Re-clustering scenarios…');
          nextC = clusterBySpecies(fieldCurves(re.next), k);
        }
        return () => {
          re.commit();
          const base = clusteringRef.current;
          if (nextC && base) {
            const c = nextC;
            setClustering(c);
            setSeasonPicks(prev => remapSeasonPicks(base, c, prev));
            setExcludedDays(prev => remapExcludedDays(base, c, prev));
            seasonInputsRef.current = null;
          }
          cascade.clearFrom(STAGE.pca);
        };
      }),
    [series, pixels, cascade]
  );

  return {
    clustering,
    busy,
    error,
    topScenarios,
    setTopScenarios,
    settledTop,
    seasonPicks,
    setPick,
    excludedDays,
    toggleExcluded,
    season,
    seasonBusy,
    seasonError,
    seasonOnly,
    toggleSeasonOnly,
    pcaScope,
    setPcaScope,
    assignment,
    run,
    insertScenes,
    clear,
  };
}
export type ScenariosState = ReturnType<typeof useScenarios>;

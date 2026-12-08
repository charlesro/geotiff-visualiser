import { useCallback, useState } from 'react';
import { Grid3x3, Layers, RotateCcw } from 'lucide-react';
import { getGeoJsonBounds } from './lib/geo';
import { DatasetDateRange } from './lib/neighbor-query';
import { cacheClear } from './lib/persist';
import type { InspectPixel, PixelZone } from './lib/pixels';
import MapPanel from './components/MapPanel';
import NdviPanel from './components/NdviPanel';
import PcaPanel from './components/PcaPanel';
import Sidebar, { StepDescriptor } from './components/Sidebar';
import PolygonsStep from './components/steps/PolygonsStep';
import ImageryStep from './components/steps/ImageryStep';
import PixelsStep from './components/steps/PixelsStep';
import ClusterStep from './components/steps/ClusterStep';
import PcaStep from './components/steps/PcaStep';
import ClusterSeasonPanel from './components/cluster/ClusterSeasonPanel';
import { STAGE, useCascade, useFitRequest, useOperation, useStoredWidth } from './hooks/workflow';
import { usePolygons } from './hooks/usePolygons';
import { useSeries } from './hooks/useSeries';
import { usePixels } from './hooks/usePixels';
import { useScenarios } from './hooks/useScenarios';
import { usePca } from './hooks/usePca';
import { useInspector } from './hooks/useInspector';
import { usePersistence } from './hooks/usePersistence';

/**
 * Polygon Time-Series PCA.
 *
 * One linear workflow: load polygons (database or file) and select them, fetch
 * a Sentinel-2 series over the selection, sort each field's pixels pure or
 * mixed with the Pixel Grid Designer's purity model, cluster the fields into
 * growth scenarios, and run a PCA on the pixel series. Each step's state and
 * actions live in its hook (src/hooks); this file wires them to the screen.
 */

type MapPixel = { id: string; lng: number; lat: number };

/** A pixel picked outside the inspector (PCA scatter, map): no series attached. */
const bare = (p: { id: string; zone: PixelZone; lng: number; lat: number }): InspectPixel => ({
  ...p,
  own: NaN,
  values: {},
});

export default function App() {
  const ops = useOperation();
  const cascade = useCascade(ops);
  const { fitRequest, requestFit } = useFitRequest();

  const polygons = usePolygons(ops, cascade, requestFit);
  const series = useSeries(ops, cascade, requestFit, polygons.polygons, polygons.selectedFeatures, polygons.selectionKey);
  const pixels = usePixels(
    ops,
    cascade,
    series.scenes,
    polygons.polygons,
    polygons.selectedFeatures,
    series.coveredFeatures,
    polygons.selectionKey
  );
  const scenarios = useScenarios(cascade, pixels.extraction, series, pixels);
  const inspector = useInspector(cascade, series.scenes, pixels.extraction, polygons.polygons);
  const persistence = usePersistence(polygons, series, pixels);

  // ----- Drawers: one on the right at a time ---------------------------------
  const [showPcaPanel, setShowPcaPanel] = useState(false);
  const [showClusterPanel, setShowClusterPanel] = useState(false);
  const [pcaPanelWidth, onPcaPanelWidth] = useStoredWidth('ppca_panel_w', 660);
  const [clusterPanelWidth, onClusterPanelWidth] = useStoredWidth('ppca_cluster_panel_w', 620);
  /** Mixed pixels flagged by the PCA-gap finder, and pixels lassoed in the scatter. */
  const [boundaryPixels, setBoundaryPixels] = useState<MapPixel[]>([]);
  const [lassoPixels, setLassoPixels] = useState<MapPixel[]>([]);
  const openClusterPanel = useCallback(() => {
    setShowPcaPanel(false);
    setShowClusterPanel(true);
  }, []);
  const openPcaPanel = useCallback(() => {
    setShowClusterPanel(false);
    setShowPcaPanel(true);
  }, []);
  const closePcaPanel = useCallback(() => {
    setShowPcaPanel(false);
    inspector.setHighlight(null);
    setBoundaryPixels([]);
    setLassoPixels([]);
  }, [inspector.setHighlight]);
  cascade.register('drawers', STAGE.scenarios, () => {
    setShowPcaPanel(false);
    setShowClusterPanel(false);
  });

  const pca = usePca(cascade, pixels.extraction, polygons.polygons, scenarios, openPcaPanel);

  const [activeStep, setActiveStep] = useState(1);
  const [datasetRange, setDatasetRange] = useState<DatasetDateRange | null>(() => {
    try {
      return JSON.parse(localStorage.getItem('ppca_dataset_range') || 'null');
    } catch {
      return null;
    }
  });
  const onDatasetRange = useCallback((range: DatasetDateRange) => {
    setDatasetRange(range);
    localStorage.setItem('ppca_dataset_range', JSON.stringify(range));
  }, []);

  /** Scatter point picked → ring on the map, which flies there clear of the drawer. */
  const pickPcaPixel = useCallback(
    (p: { id: string; zone: PixelZone; lng: number; lat: number } | null) => {
      inspector.setHighlight(p ? bare(p) : null);
      if (p) {
        const d = 0.0008; // about 80 m: field scale around the pixel
        requestFit([p.lng - d, p.lat - d, p.lng + d, p.lat + d], { padRight: pcaPanelWidth, maxZoom: 17 });
      }
    },
    [inspector.setHighlight, requestFit, pcaPanelWidth]
  );
  /** Pixel square clicked on the map → highlighted in the scatter; again to clear. */
  const pickMapPixel = useCallback(
    (p: { id: string; zone: string; lng: number; lat: number }) =>
      inspector.setHighlight(prev => (prev?.id === p.id ? null : bare({ ...p, zone: p.zone as PixelZone }))),
    [inspector.setHighlight]
  );

  const resetAll = useCallback(() => {
    ops.cancel();
    persistence.abandonRestore();
    polygons.clear();
    setActiveStep(1);
    cacheClear();
  }, [ops, persistence.abandonRestore, polygons.clear]);

  const x = pixels.extraction;
  const { clustering, season } = scenarios;
  const steps: StepDescriptor[] = [
    {
      id: 1,
      title: 'Polygons',
      summary: polygons.polygons
        ? `${polygons.polygons.features.length} loaded (${polygons.sourceLabel}) · ${polygons.selectedIds.size} selected`
        : 'Load from database or file',
      enabled: true,
      done: polygons.selectedIds.size > 0,
      onReset: polygons.clear,
      canReset: polygons.polygons !== null,
      content: (
        <PolygonsStep
          polygons={polygons.polygons}
          sourceLabel={polygons.sourceLabel}
          selectedIds={polygons.selectedIds}
          busy={polygons.busy}
          error={polygons.error}
          onLoadFromDb={polygons.loadFromDb}
          onMergeFromDb={polygons.mergeFromDb}
          onToggleBordering={polygons.toggleBordering}
          hiddenBorderingCount={polygons.stashedBordering.length}
          onLoadFromFile={polygons.loadFromFile}
          onCancel={ops.cancel}
          onDatasetRange={onDatasetRange}
          onToggle={polygons.toggle}
          onSelectAll={polygons.selectAll}
          onClearSelection={polygons.clearSelection}
          onZoomTo={f => requestFit(getGeoJsonBounds(f))}
        />
      ),
    },
    {
      id: 2,
      title: 'Sentinel-2 time series',
      summary: series.scenes.length > 0 ? `${series.scenes.length} scenes fetched` : 'Fetch imagery over the selection',
      enabled: polygons.selectedIds.size > 0,
      done: series.scenes.length > 0,
      onReset: () => cascade.clearFrom(STAGE.series),
      canReset: series.scenes.length > 0,
      content: (
        <ImageryStep
          scenes={series.scenes}
          selectedCount={polygons.selectedIds.size}
          busy={series.busy}
          progress={series.progress}
          error={series.error}
          failedDates={series.failedDates}
          partialDates={series.partialDates}
          heterogeneous={series.heterogeneous}
          selectionChanged={series.selectionChanged}
          onFetch={series.fetch}
          onCancel={ops.cancel}
          datasetRange={datasetRange}
          previewSceneId={series.previewSceneId}
          onPreviewScene={series.setPreviewSceneId}
          onDeleteScene={series.busy ? undefined : series.deleteScene}
        />
      ),
    },
    {
      id: 3,
      title: 'Pure pixels',
      summary: x
        ? `${x.counts[0].toLocaleString()} pure / ${(x.n - x.counts[0]).toLocaleString()} mixed px · from ${Math.round(x.threshold * 100)} %`
        : 'Sort each field’s pixels pure or mixed',
      enabled: series.scenes.length > 0,
      done: x !== null,
      onReset: () => cascade.clearFrom(STAGE.pixels),
      canReset: x !== null,
      content: (
        <PixelsStep
          extraction={x}
          busy={pixels.busy}
          progress={pixels.progress}
          error={pixels.error}
          sceneCount={series.scenes.length}
          selectedCount={polygons.selectedIds.size}
          coveredCount={series.coveredFeatures.length}
          stale={pixels.stale}
          onRun={pixels.run}
          onCancel={ops.cancel}
        />
      ),
    },
    {
      id: 4,
      title: 'Growth scenarios',
      summary: clustering
        ? `${clustering.groups.length} species · up to ${clustering.k} scenarios each`
        : 'Cluster fields & pick the growing season',
      enabled: x !== null,
      done: clustering !== null,
      onReset: () => cascade.clearFrom(STAGE.scenarios),
      canReset: clustering !== null,
      content: (
        <ClusterStep
          extraction={x}
          clustering={clustering}
          busy={scenarios.busy}
          season={season}
          seasonOnly={scenarios.seasonOnly}
          onOpen={openClusterPanel}
        />
      ),
    },
    {
      id: 5,
      title: 'PCA',
      summary: pca.result
        ? `PC1 ${pca.result.explained[0].toFixed(1)}% · PC2 ${(pca.result.explained[1] || 0).toFixed(1)}%`
        : 'Principal components of the pixel series',
      enabled: x !== null,
      done: pca.result !== null,
      onReset: () => {
        pca.clearResult();
        closePcaPanel();
      },
      canReset: pca.result !== null,
      content: (
        <PcaStep
          extraction={x}
          clustering={clustering}
          scope={scenarios.pcaScope}
          onScopeChange={scenarios.setPcaScope}
          topScenarios={scenarios.topScenarios}
          fields={pca.fields}
          onFieldsChange={pca.setFields}
          fieldGroups={pca.fieldGroups}
          fitZones={pca.fitZones}
          onFitZonesChange={pca.setFitZones}
          projectZones={pca.projectZones}
          onProjectZonesChange={pca.setProjectZones}
          result={pca.result}
          busy={pca.busy}
          error={pca.error}
          onRun={pca.run}
          seasonOnly={scenarios.seasonOnly}
          season={season}
          onOpenClusterWindow={openClusterPanel}
          onOpenResults={openPcaPanel}
          onExportCsv={pca.exportCsv}
        />
      ),
    },
  ];

  return (
    <div className="flex h-full flex-col bg-[#0b0e11] font-sans text-slate-200">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#11151a] px-4">
        <div className="flex items-center gap-2.5">
          <Layers className="h-4.5 w-4.5 text-sky-400" />
          <h1 className="text-sm font-semibold tracking-tight">Polygon Time-Series PCA</h1>
          <span className="text-xs text-slate-600">Sentinel-2 · pure vs mixed pixels</span>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="./pixel-grid.html"
            className="flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs text-sky-300 transition-colors hover:bg-sky-500/20"
          >
            <Grid3x3 className="h-3 w-3" /> Pixel Grid Designer
          </a>
          <button
            onClick={resetAll}
            className="flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1 text-xs text-slate-400 transition-colors hover:text-slate-200"
          >
            <RotateCcw className="h-3 w-3" /> Reset
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <Sidebar steps={steps} activeStep={activeStep} onActivate={setActiveStep} />
        <main className="relative min-w-0 flex-1">
          <MapPanel
            polygons={polygons.polygons}
            selectedIds={polygons.selectedIds}
            onTogglePolygon={polygons.toggle}
            onBoxSelect={polygons.selectByBox}
            onClearSelection={polygons.clearSelection}
            extraction={x}
            clusterAssignment={scenarios.assignment}
            clusterVersion={(clustering?.createdAt ?? 0) + scenarios.settledTop}
            preview={series.preview}
            clusterGrids={series.clusterGrids}
            boundaryPixels={boundaryPixels}
            selectedPixels={lassoPixels}
            scenes={series.scenes}
            previewSceneId={series.previewSceneId}
            onPreviewScene={series.setPreviewSceneId}
            onDeleteScene={series.busy ? undefined : series.deleteScene}
            onInspectPolygon={inspector.inspect}
            inspectPixels={inspector.inspection?.pixels ?? null}
            highlightPixel={inspector.highlight}
            onPickPixel={inspector.togglePixel}
            pcaPickMode={showPcaPanel && pca.result !== null}
            onPickMapPixel={pickMapPixel}
            fitRequest={fitRequest}
          />
          <NdviPanel
            inspection={inspector.inspection}
            busy={inspector.busy}
            error={inspector.error}
            onClose={inspector.close}
            onSelectDate={series.previewDate}
            highlightPixel={inspector.highlight}
            onHighlightPixel={inspector.setHighlight}
            seasonWindow={scenarios.seasonOnly ? season?.window ?? null : null}
            seasonOn={scenarios.seasonOnly}
            onToggleSeason={scenarios.toggleSeasonOnly}
            seasonBusy={scenarios.seasonBusy}
            seasonError={scenarios.seasonError}
          />
          {showClusterPanel && (
            <ClusterSeasonPanel
              width={clusterPanelWidth}
              onWidthChange={onClusterPanelWidth}
              onClose={() => setShowClusterPanel(false)}
              extraction={x}
              clustering={clustering}
              // An insert re-clusters underneath; clustering on top of it would race.
              busy={scenarios.busy || series.busy}
              error={scenarios.error}
              onRun={scenarios.run}
              topScenarios={scenarios.topScenarios}
              onTopScenariosChange={scenarios.setTopScenarios}
              periods={scenarios.seasonPicks}
              onPeriodChange={scenarios.setPick}
              excludedDays={scenarios.excludedDays}
              onToggleExcluded={scenarios.toggleExcluded}
              canAddScenes={polygons.selectedFeatures.length > 0 && x !== null}
              onFindScenes={series.findCandidates}
              onCheckClarity={series.checkClarity}
              onInsertScenes={scenarios.insertScenes}
              onStopInsert={ops.cancel}
              seriesBusy={series.busy}
              seriesProgress={series.progress}
              seriesError={series.error}
            />
          )}
          {showPcaPanel && pca.result && (
            <PcaPanel
              result={pca.result}
              busy={pca.busy}
              width={pcaPanelWidth}
              onWidthChange={onPcaPanelWidth}
              clusterAssignment={scenarios.assignment}
              projectZones={pca.projectZones}
              onProjectZonesChange={pca.setProjectZones}
              method={pca.method}
              onMethodChange={pca.setMethod}
              highlightPixelId={inspector.highlight?.id ?? null}
              onPickPixel={pickPcaPixel}
              onBoundaryPixels={setBoundaryPixels}
              onSelectPixels={setLassoPixels}
              onClose={closePcaPanel}
              onExportCsv={pca.exportCsv}
            />
          )}
        </main>
      </div>
    </div>
  );
}

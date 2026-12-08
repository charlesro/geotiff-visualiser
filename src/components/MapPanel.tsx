import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, GeoJSON, ImageOverlay, CircleMarker, Pane, ScaleControl, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Bbox, projectToCrs } from '../lib/geo';
import { polygonLabel } from '../lib/polygon-source';
import { PixelExtraction, InspectPixel, cellIndex, fieldKeyOf, pixelId, zoneOf } from '../lib/pixels';
import { CLUSTER_COLORS } from '../lib/species-clusters';
import { ZONE_CLASSES, zoneColor, speciesColor } from '../lib/legend';
import { renderAnalysisGridPreview } from '../lib/mosaic';
import { DEFAULT_OPTIONS } from '../lib/layer-factory';
import { GeoTIFFData } from '../lib/geotiff-utils';
import { LegendRow } from './ui';
import PixelLayer, { RotatedImageOverlay } from './PixelLayer';
import { RasterLayer } from '../types';
import SceneTimeline from './SceneTimeline';
import { Activity, Eye, EyeOff, Square } from 'lucide-react';
import { cn } from '../lib/utils';

/**
 * The single map of the app: polygons (click to select), the extracted pixels
 * as squares coloured by class, and a true-colour preview of a fetched scene.
 */

export interface ScenePreview {
  url: string;
  bounds: [[number, number], [number, number]];
  opacity: number;
  /** When set, the image is placed rotated at these true corners (UTM grid)
   *  instead of axis-aligned over `bounds`, so its pixels line up with dots. */
  corners?: { topLeft: [number, number]; topRight: [number, number]; bottomLeft: [number, number] } | null;
}

interface MapPanelProps {
  polygons: any | null;
  selectedIds: Set<number>;
  onTogglePolygon: (pid: number) => void;
  /** Add a batch of polygons to the selection (box draw); never deselects. */
  onBoxSelect: (pids: number[]) => void;
  /** Clear the whole selection. */
  onClearSelection: () => void;
  extraction: PixelExtraction | null;
  preview: ScenePreview | null;
  /** Native-10 m analysis grids of the previewed scene; rendered lazily, only
   *  those in view, over the coarse mosaic. */
  clusterGrids: GeoTIFFData[];
  /** Mixed pixels flagged as boundaries by the PCA-gap finder. */
  boundaryPixels: { id: string; lng: number; lat: number }[];
  /** Pixels lassoed in the PCA scatter, mirrored on the map. */
  selectedPixels: { id: string; lng: number; lat: number }[];
  scenes: RasterLayer[];
  previewSceneId: string | null;
  onPreviewScene: (id: string | null) => void;
  /** Absent while scenes download (an insert would put a removed scene back). */
  onDeleteScene?: (id: string) => void;
  /** Called with the clicked polygon while "Inspect NDVI" mode is active. */
  onInspectPolygon: (feature: any) => void;
  /** Field key → scenario index from step 4; colours the clustered fields. */
  clusterAssignment: Map<string, number> | null;
  clusterVersion: number;
  /** Pixels of the polygon open in the NDVI inspector — clickable markers. */
  inspectPixels: InspectPixel[] | null;
  /** Pixel picked in the NDVI panel or on the map, marked with a white ring. */
  highlightPixel: { id?: string; lng: number; lat: number } | null;
  onPickPixel: (pixel: InspectPixel) => void;
  /** When the PCA panel is open, a click on a pixel square picks that pixel. */
  pcaPickMode: boolean;
  onPickMapPixel: (p: { id: string; zone: string; lng: number; lat: number }) => void;
  /** Changes to this object trigger a fitBounds. `padRight` keeps the target
   *  clear of a drawer covering the right side of the map. */
  fitRequest: { bounds: Bbox; token: number; padRight?: number; maxZoom?: number } | null;
}

const BASEMAPS = {
  satellite: {
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics',
  },
  ign: {
    label: 'IGN Ortho',
    url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg',
    attribution: '© IGN — Géoplateforme',
  },
  topo: {
    label: 'Topo',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles © Esri — Source: Esri, HERE, Garmin, FAO, NOAA',
  },
  // Esri's keyless Dark Gray Canvas: CARTO's dark_all now watermarks every tile
  // with "API KEY REQUIRED". Esri's imagery ends at zoom 16 — see maxNativeZoom.
  dark: {
    label: 'Dark',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors',
  },
  streets: {
    label: 'Streets',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
  },
} as const;

type BasemapKey = keyof typeof BASEMAPS;

function FitController({ fitRequest }: { fitRequest: MapPanelProps['fitRequest'] }) {
  const map = useMap();
  useEffect(() => {
    if (!fitRequest) return;
    const [minLng, minLat, maxLng, maxLat] = fitRequest.bounds;
    map.fitBounds(
      [
        [minLat, minLng],
        [maxLat, maxLng],
      ],
      {
        paddingTopLeft: [40, 40],
        paddingBottomRight: [40 + (fitRequest.padRight ?? 0), 40],
        maxZoom: fitRequest.maxZoom ?? 16,
      }
    );
  }, [fitRequest, map]);
  return null;
}

/**
 * Native-10 m windows of the previewed scene, drawn over the coarse mosaic.
 * A wide selection has hundreds of these grids; rendering them all (each is a
 * canvas → data URL, and each overlay recomputes its transform on every map
 * move) stalls and flickers. So only the grids inside the current viewport are
 * rendered, capped, and their image is built lazily and cached per scene.
 */
function ClusterPreviewLayer({ grids, sceneId, zoom }: { grids: GeoTIFFData[]; sceneId: string | null; zoom: number }) {
  const map = useMap();
  const [, bump] = useState(0);
  useMapEvents({ moveend: () => bump(n => n + 1), zoomend: () => bump(n => n + 1) });

  // Cache the rendered preview per (scene, grid); drop it when the scene flips.
  const cacheRef = useRef(new Map<string, ReturnType<typeof renderAnalysisGridPreview>>());
  const sceneRef = useRef<string | null>(null);
  if (sceneRef.current !== sceneId) {
    cacheRef.current.clear();
    sceneRef.current = sceneId;
  }

  // Below this zoom the coarse mosaic carries the imagery; the 10 m grids only
  // matter once individual pixels resolve.
  if (zoom < 14 || grids.length === 0) return null;

  const view = map.getBounds().pad(0.25);
  const center = map.getCenter();
  const mid = (b: [[number, number], [number, number]]) => [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
  const visible = grids
    .map((grid, idx) => ({ idx, grid }))
    .filter(({ grid }) => grid.bounds && view.intersects(L.latLngBounds(grid.bounds[0], grid.bounds[1])));
  visible.sort((a, b) => {
    const ma = mid(a.grid.bounds);
    const mb = mid(b.grid.bounds);
    const da = (ma[0] - center.lat) ** 2 + (ma[1] - center.lng) ** 2;
    const db = (mb[0] - center.lat) ** 2 + (mb[1] - center.lng) ** 2;
    return da - db;
  });

  return (
    <>
      {visible.slice(0, 30).map(({ idx, grid }) => {
        const key = `${sceneId}:${idx}`;
        let p = cacheRef.current.get(key);
        if (!p) {
          p = renderAnalysisGridPreview(grid, DEFAULT_OPTIONS);
          cacheRef.current.set(key, p);
        }
        if (!p.url) return null;
        return p.corners ? (
          <RotatedImageOverlay key={key} url={p.url} corners={p.corners} opacity={0.95} />
        ) : (
          <ImageOverlay key={key} url={p.url} bounds={grid.bounds} opacity={0.95} className="pixel-perfect" />
        );
      })}
    </>
  );
}

/** Report the map's zoom so the coarse mosaic can hide when zoomed in. */
function ZoomWatcher({ onZoom }: { onZoom: (z: number) => void }) {
  const map = useMap();
  useEffect(() => onZoom(map.getZoom()), [map, onZoom]);
  useMapEvents({ zoomend: () => onZoom(map.getZoom()) });
  return null;
}

const pickCells = new WeakMap<PixelExtraction, Map<number, number>>();

/**
 * While the PCA panel is open, a click on the map picks the pixel whose square
 * it landed in: the click is placed on the lattice and looked up, one step
 * whatever the number of pixels.
 */
function PixelPicker({
  active,
  extraction,
  onPick,
}: {
  active: boolean;
  extraction: PixelExtraction | null;
  onPick: (p: { id: string; zone: string; lng: number; lat: number }) => void;
}) {
  // Built the first time pick mode is on, not with every sort; kept per table.
  const cells = useMemo(() => {
    if (!active || !extraction) return null;
    let c = pickCells.get(extraction);
    if (!c) pickCells.set(extraction, (c = cellIndex(extraction)));
    return c;
  }, [active, extraction]);
  useMapEvents({
    click: e => {
      if (!active || !extraction || !cells) return;
      const [x, y] = projectToCrs(extraction.crs, e.latlng.lng, e.latlng.lat);
      const i = cells.get(Math.floor(x / extraction.res) * 2_000_000 + Math.floor(y / extraction.res));
      if (i === undefined) return;
      onPick({ id: pixelId(extraction, i), zone: zoneOf(extraction, i), lng: extraction.lng[i], lat: extraction.lat[i] });
    },
  });
  return null;
}

function BboxSelector({ polygons, onSelectBox }: { polygons: any | null; onSelectBox: (pids: number[]) => void }) {
  const map = useMap();
  const [drawMode, setDrawMode] = useState(false);
  const [firstPoint, setFirstPoint] = useState<L.LatLng | null>(null);
  const [rect, setRect] = useState<L.Rectangle | null>(null);
  const [marker, setMarker] = useState<L.CircleMarker | null>(null);

  useMapEvents({
    click: (e) => {
      if (!drawMode) return;

      if (!firstPoint) {
        // First click — place a corner marker and wait for the second click
        if (marker) map.removeLayer(marker);
        const m = L.circleMarker(e.latlng, { radius: 5, color: '#38bdf8', fillColor: '#38bdf8', fillOpacity: 1, weight: 2 });
        m.addTo(map);
        setMarker(m);
        setFirstPoint(e.latlng);
      } else {
        // Second click — complete the rectangle
        const bounds = L.latLngBounds(firstPoint, e.latlng);
        if (rect) map.removeLayer(rect);
        if (marker) map.removeLayer(marker);
        setRect(null);
        setMarker(null);
        setFirstPoint(null);

        // Add every polygon whose bounds intersect the drawn box to the
        // selection in one batch (a box always *adds*, never toggles off).
        if (polygons?.features) {
          const hits: number[] = [];
          for (const f of polygons.features) {
            if (!f.properties?.__pid && f.properties?.__pid !== 0) continue;
            try {
              if (L.geoJSON(f).getBounds().intersects(bounds)) hits.push(f.properties.__pid);
            } catch {
              /* skip invalid geometries */
            }
          }
          if (hits.length) onSelectBox(hits);
        }
        setDrawMode(false);
      }
    },
    mousemove: (e) => {
      if (!drawMode || !firstPoint) return;
      if (rect) map.removeLayer(rect);
      const newRect = L.rectangle(
        [[firstPoint.lat, firstPoint.lng], [e.latlng.lat, e.latlng.lng]],
        { color: '#38bdf8', fill: true, fillOpacity: 0.1, weight: 2, dashArray: '5 5' }
      );
      newRect.addTo(map);
      setRect(newRect);
    },
  });

  const cancel = () => {
    if (rect) map.removeLayer(rect);
    if (marker) map.removeLayer(marker);
    setRect(null);
    setMarker(null);
    setFirstPoint(null);
    setDrawMode(false);
  };

  return (
    <button
      onClick={() => (drawMode ? cancel() : setDrawMode(true))}
      className={cn(
        'absolute left-3 top-12 z-[1000] flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
        drawMode && !firstPoint && 'border-sky-400 bg-sky-500/20 text-sky-200',
        drawMode && firstPoint && 'border-amber-400 bg-amber-500/20 text-amber-200',
        !drawMode && 'border-white/10 bg-[#11151acc] text-slate-300 hover:text-slate-200'
      )}
    >
      <Square className="h-3.5 w-3.5" />
      {!drawMode && 'Select by box'}
      {drawMode && !firstPoint && 'Click first corner…'}
      {drawMode && firstPoint && 'Click second corner…'}
    </button>
  );
}

export default function MapPanel({ polygons, selectedIds, onTogglePolygon, onBoxSelect, onClearSelection, extraction, clusterAssignment, clusterVersion, preview, clusterGrids, boundaryPixels, selectedPixels, scenes, previewSceneId, onPreviewScene, onDeleteScene, onInspectPolygon, inspectPixels, highlightPixel, onPickPixel, pcaPickMode, onPickMapPixel, fitRequest }: MapPanelProps) {
  const [basemap, setBasemap] = useState<BasemapKey>('dark');
  const [mapZoom, setMapZoom] = useState(0);
  const [showZoneDots, setShowZoneDots] = useState(true);
  // Once zoomed in far enough for the native-10 m windows to resolve, hide the
  // coarse mosaic so the zone dots sit on their true 10 m pixels, not on the
  // much coarser preview squares.
  const hideCoarseMosaic = clusterGrids.length > 0 && mapZoom >= 15;
  const [probeMode, setProbeMode] = useState(false);
  // Polygon click handlers are bound when the GeoJSON layer mounts (the
  // layer only remounts when polygons/selection change); read the mode and
  // the callbacks through refs so the bound handlers never go stale.
  const probeRef = useRef(probeMode);
  probeRef.current = probeMode;
  // While picking PCA pixels, polygon clicks must not also toggle selection.
  const pcaPickRef = useRef(pcaPickMode);
  pcaPickRef.current = pcaPickMode;
  const handlersRef = useRef({ onTogglePolygon, onInspectPolygon });
  handlersRef.current = { onTogglePolygon, onInspectPolygon };

  // What the polygon outlines encode right now — drives both the colouring
  // and the legend, so the two can never disagree.
  const polygonMode: 'scenario' | 'species' | 'neutral' =
    clusterAssignment && clusterAssignment.size > 0 ? 'scenario' : extraction && showZoneDots ? 'neutral' : 'species';

  // GeoJSON layers only restyle when remounted, so key them on their inputs,
  // except the selection: a click restyles the layers in place (remounting
  // thousands of polygons and tooltips per click was the slow part).
  const polygonsKey = useMemo(
    () => `polys-${polygons?.features?.length ?? 0}-cl${clusterVersion}-${polygonMode}`,
    [polygons, clusterVersion, polygonMode]
  );

  // Legend data for the active polygon encoding.
  const speciesLegend = useMemo<[string, number][]>(() => {
    if (!polygons || polygonMode === 'scenario') return [];
    const counts = new Map<string, number>();
    for (const f of polygons.features) {
      const s = f.properties?.crp_lbl ?? f.properties?.species;
      if (s == null) continue;
      counts.set(String(s), (counts.get(String(s)) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [polygons, polygonMode]);

  const scenarioLegend = useMemo<[number, number][]>(() => {
    if (polygonMode !== 'scenario' || !clusterAssignment) return [];
    const counts = new Map<number, number>();
    for (const v of clusterAssignment.values()) counts.set(v, (counts.get(v) || 0) + 1);
    return Array.from(counts.entries()).sort((a, b) => a[0] - b[0]);
  }, [clusterAssignment, polygonMode]);


  const polygonStyle = (feature: any) => {
    const selected = selectedIds.has(feature?.properties?.__pid);
    // The base colour keeps encoding the active mode (species / scenario /
    // muted) even when selected — selection is shown only as a thicker
    // outline, never a colour change, so the field's own colour stays.
    const scenario = clusterAssignment?.get(fieldKeyOf(feature?.properties));
    let base: string;
    let fillOpacity: number;
    if (scenario !== undefined) {
      base = CLUSTER_COLORS[scenario % CLUSTER_COLORS.length];
      fillOpacity = 0.3;
    } else if (polygonMode === 'neutral') {
      // Pixel zones drawn: keep each field's species colour on the outline so
      // polygons stay identifiable, and just mute the fill so the
      // class-coloured dots inside dominate.
      base = speciesColor(feature?.properties?.crp_lbl);
      fillOpacity = 0.04;
    } else {
      base = speciesColor(feature?.properties?.crp_lbl);
      fillOpacity = 0.12;
    }
    return {
      // Full-opacity, thick outlines so field boundaries read clearly; the
      // fill stays muted (the dots / species fill carry the colour inside).
      // Selection just thickens the same-coloured outline.
      color: base,
      weight: selected ? 5 : 2.5,
      opacity: 1,
      fillColor: base,
      fillOpacity: selected ? Math.max(fillOpacity, 0.2) : fillOpacity,
    };
  };

  // Outline-only version of the polygon style, drawn as a separate non-interactive
  // layer on top of the pixel-zone dots so the field contours stay visible over
  // them (the filled, clickable layer below keeps handling selection).
  const outlineStyle = (feature: any) => {
    const s = polygonStyle(feature);
    return { color: s.color, weight: s.weight, opacity: s.opacity, fill: false };
  };

  // The handlers bound at mount read the current style and selection.
  const styleRef = useRef({ polygonStyle, outlineStyle, selectedIds });
  styleRef.current = { polygonStyle, outlineStyle, selectedIds };
  const fillLayer = useRef<L.GeoJSON | null>(null);
  const outlineLayer = useRef<L.GeoJSON | null>(null);
  useEffect(() => {
    fillLayer.current?.setStyle(f => styleRef.current.polygonStyle(f));
    outlineLayer.current?.setStyle(f => styleRef.current.outlineStyle(f));
  }, [selectedIds]);

  const onEachPolygon = (feature: any, layer: L.Layer) => {
    const path = layer as L.Path;
    const scenario = clusterAssignment?.get(fieldKeyOf(feature?.properties));
    const label = polygonLabel(feature) + (scenario !== undefined ? ` · scenario ${scenario + 1}` : '');
    layer.bindTooltip(label, { sticky: true, direction: 'top', opacity: 0.9 });
    layer.on({
      click: () => {
        if (pcaPickRef.current) return; // pixel-pick mode owns clicks
        if (probeRef.current) handlersRef.current.onInspectPolygon(feature);
        else handlersRef.current.onTogglePolygon(feature.properties.__pid);
      },
      mouseover: () => path.setStyle({ weight: styleRef.current.selectedIds.has(feature?.properties?.__pid) ? 6.5 : 4 }),
      mouseout: () => path.setStyle(styleRef.current.polygonStyle(feature)),
    });
  };

  return (
    <div className="relative h-full w-full">
      <MapContainer
        center={[46.5, 2.5]}
        zoom={6}
        className="h-full w-full"
        preferCanvas
        zoomControl={true}
        attributionControl={true}
      >
        <TileLayer key={basemap} url={BASEMAPS[basemap].url} attribution={BASEMAPS[basemap].attribution} maxZoom={19} maxNativeZoom={basemap === 'dark' ? 16 : undefined} />
        <ScaleControl position="bottomleft" />
        <FitController fitRequest={fitRequest} />
        <BboxSelector polygons={polygons} onSelectBox={onBoxSelect} />
        <PixelPicker active={pcaPickMode} extraction={extraction} onPick={onPickMapPixel} />
        <ZoomWatcher onZoom={setMapZoom} />
        <button
          onClick={() => setProbeMode(p => !p)}
          className={cn(
            'absolute left-3 top-[5.5rem] z-[1000] flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
            probeMode
              ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
              : 'border-white/10 bg-[#11151acc] text-slate-300 hover:text-slate-200'
          )}
          title="When active, clicking a polygon shows its NDVI time series instead of selecting it"
        >
          <Activity className="h-3.5 w-3.5" />
          {probeMode ? 'Click a polygon…' : 'Inspect NDVI'}
        </button>

        {/* react-leaflet's ImageOverlay never updates `url` in place — key the
            overlays on the previewed scene so switching dates swaps the image. */}
        {preview && !hideCoarseMosaic && (
          <ImageOverlay
            key={`preview-${previewSceneId}`}
            url={preview.url}
            bounds={preview.bounds}
            opacity={preview.opacity}
            className="pixel-perfect"
          />
        )}
        <ClusterPreviewLayer grids={clusterGrids} sceneId={previewSceneId} zoom={mapZoom} />

        {polygons && (
          <GeoJSON ref={fillLayer} key={polygonsKey} data={polygons} style={polygonStyle} onEachFeature={onEachPolygon} />
        )}

        {/* Field outlines, redrawn in a top pane (z-index above the overlay and
            marker panes) so they sit above EVERYTHING — dots, boundary markers,
            selection — and never get covered. */}
        {polygons && (
          <Pane name="field-outlines" style={{ zIndex: 640, pointerEvents: 'none' }}>
            <GeoJSON
              ref={outlineLayer}
              key={`outline-${polygonsKey}`}
              data={polygons}
              style={outlineStyle}
              interactive={false}
              pane="field-outlines"
            />
          </Pane>
        )}

        {extraction && showZoneDots && <PixelLayer extraction={extraction} />}

        {/* Pixels of the inspected polygon: click one to highlight its curve. */}
        {inspectPixels?.map(p => {
          const selected = highlightPixel?.id === p.id;
          return (
            <CircleMarker
              key={p.id}
              center={[p.lat, p.lng]}
              radius={selected ? 6.5 : 4.5}
              pathOptions={{
                color: selected ? '#ffffff' : '#0b0e11',
                weight: selected ? 2.5 : 1,
                fillColor: zoneColor(p.zone),
                fillOpacity: 0.95,
              }}
              eventHandlers={{ click: () => onPickPixel(p) }}
            />
          );
        })}
        {boundaryPixels.map((p, i) => (
          <CircleMarker
            key={`bnd-${i}`}
            center={[p.lat, p.lng]}
            radius={5}
            pathOptions={{ color: '#e879f9', weight: 2, fill: true, fillColor: '#e879f9', fillOpacity: 0.5 }}
            interactive={false}
          />
        ))}
        {selectedPixels.map((p, i) => (
          <CircleMarker
            key={`sel-${i}`}
            center={[p.lat, p.lng]}
            radius={5}
            pathOptions={{ color: '#22d3ee', weight: 2, fill: true, fillColor: '#22d3ee', fillOpacity: 0.55 }}
            interactive={false}
          />
        ))}
        {highlightPixel && (
          <>
            <CircleMarker
              center={[highlightPixel.lat, highlightPixel.lng]}
              radius={14}
              pathOptions={{ color: '#0b0e11', weight: 5, fill: false, opacity: 0.6 }}
              interactive={false}
            />
            <CircleMarker
              center={[highlightPixel.lat, highlightPixel.lng]}
              radius={14}
              pathOptions={{ color: '#ffffff', weight: 2.5, fill: false }}
              interactive={false}
            />
            <CircleMarker
              center={[highlightPixel.lat, highlightPixel.lng]}
              radius={2.5}
              pathOptions={{ stroke: false, fillColor: '#ffffff', fillOpacity: 1 }}
              interactive={false}
            />
          </>
        )}
      </MapContainer>

      {/* Basemap switcher */}
      <div className="absolute right-3 top-3 z-[1000] flex overflow-hidden rounded-md border border-white/10 bg-[#11151acc] text-xs backdrop-blur">
        {(Object.keys(BASEMAPS) as BasemapKey[]).map(key => (
          <button
            key={key}
            onClick={() => setBasemap(key)}
            className={`px-3 py-1.5 transition-colors ${
              basemap === key ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {BASEMAPS[key].label}
          </button>
        ))}
      </div>

      {/* Scene timeline */}
      <SceneTimeline
        scenes={scenes}
        previewSceneId={previewSceneId}
        onPreviewScene={onPreviewScene}
        onDeleteScene={onDeleteScene}
      />

      {/* Legend — one panel, every colour on screen explained. Sits above the
          scene timeline when one is shown. */}
      {polygons && (
        <div
          className={cn(
            'absolute right-3 z-[1000] w-60 overflow-y-auto rounded-md border border-white/10 bg-[#11151acc] px-3 py-2 backdrop-blur',
            scenes.length > 0 ? 'bottom-20 max-h-[calc(100%-7rem)]' : 'bottom-6 max-h-[calc(100%-4rem)]'
          )}
        >
          {/* What the polygon outlines mean */}
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Fields · {polygonMode === 'scenario' ? 'growth scenario' : 'by species'}
          </div>
          {polygonMode !== 'scenario' &&
            speciesLegend.slice(0, 6).map(([s, c]) => (
              <LegendRow key={s} color={speciesColor(s)} label={s} count={c} shape="square" />
            ))}
          {polygonMode !== 'scenario' && speciesLegend.length > 6 && (
            <div className="py-0.5 text-[10px] text-slate-600">+{speciesLegend.length - 6} more species</div>
          )}
          {polygonMode === 'scenario' &&
            scenarioLegend.map(([n, c]) => (
              <LegendRow key={n} color={CLUSTER_COLORS[n % CLUSTER_COLORS.length]} label={`Scenario ${n + 1}`} count={c} shape="square" />
            ))}
          {polygonMode === 'neutral' && (
            <div className="py-0.5 text-[11px] text-slate-500">Pixel classes are the squares below.</div>
          )}
          {selectedIds.size > 0 && (
            <button onClick={onClearSelection} className="group flex w-full items-center gap-2 py-0.5 text-left" title="Clear the selection">
              <span className="h-2.5 w-2.5 shrink-0 rounded-[3px] border-2 border-slate-200 bg-transparent" />
              <span className="min-w-0 flex-1 truncate text-xs text-slate-300 group-hover:text-white">
                Selected <span className="text-slate-500 group-hover:text-slate-300">· clear</span>
              </span>
              <span className="shrink-0 tabular-nums text-xs text-slate-500">{selectedIds.size.toLocaleString()}</span>
            </button>
          )}

          {/* What the pixel squares mean */}
          {extraction && (
            <div className="mt-2 border-t border-white/10 pt-2">
              <div className="mb-1 flex items-start justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Pixels · {extraction.metric} · pure from {Math.round(extraction.threshold * 100)} %
                </span>
                <button
                  onClick={() => setShowZoneDots(s => !s)}
                  className="shrink-0 text-slate-400 transition-colors hover:text-white"
                  title={showZoneDots ? 'Hide the pixels' : 'Show the pixels'}
                >
                  {showZoneDots ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </button>
              </div>
              {ZONE_CLASSES.map((z, code) => (
                <LegendRow key={z.key} color={z.color} label={z.short} count={extraction.counts[code]} shape="square" />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

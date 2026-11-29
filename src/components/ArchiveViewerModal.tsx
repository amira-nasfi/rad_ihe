import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import dcmjs from 'dcmjs';
import type { Study } from '../../shared/domain';
import { dicomValue, measurementMm, sortSlices, windowPixel, type DicomJson } from '../../shared/dicomGeometry';
import { Badge, Button, Overlay, OverlayHeader } from '../ui';

// WADO-RS returns multipart/related. Extract bytes, never decode the binary payload as text.
function dicomPart(bytes: Uint8Array, contentType: string) {
  if (contentType.startsWith('application/dicom') && !contentType.startsWith('application/dicom+')) return bytes;
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  if (!boundary) throw new Error('Invalid WADO-RS multipart boundary');
  const marker = new TextEncoder().encode(`\r\n--${boundary}`);
  let start = -1;
  for (let i = 0; i < bytes.length - 3; i++) if (bytes[i] === 13 && bytes[i+1] === 10 && bytes[i+2] === 13 && bytes[i+3] === 10) { start = i + 4; break; }
  if (start < 0) throw new Error('Missing WADO-RS part headers');
  for (let i = start; i <= bytes.length - marker.length; i++) {
    if (marker.every((value, offset) => bytes[i+offset] === value)) return bytes.slice(start, i);
  }
  throw new Error('Truncated WADO-RS response');
}

type ParsedSlice = {
  tags: Record<string, any>;
  hu: Float32Array;
  width: number;
  height: number;
  invert: boolean;
};

const WINDOW_PRESETS: Array<{ label: string; wc: number; ww: number; modalities: Array<'CT' | 'MR' | 'XR'> }> = [
  { label: 'Abdomen / Soft Tissue', wc: 40, ww: 400, modalities: ['CT'] },
  { label: 'Pancreas / Liver', wc: 60, ww: 180, modalities: ['CT'] },
  { label: 'Lung', wc: -600, ww: 1500, modalities: ['CT'] },
  { label: 'Bone', wc: 300, ww: 1500, modalities: ['CT'] },
  { label: 'Brain', wc: 40, ww: 80, modalities: ['CT'] },
  { label: 'MR Standard', wc: 500, ww: 1000, modalities: ['MR'] },
  { label: 'MR High Contrast', wc: 600, ww: 600, modalities: ['MR'] },
];

export function ArchiveViewerModal({ study, baseUrl, onClose }: { study: Study; baseUrl: string; onClose: () => void }) {
  const root = `${baseUrl}/api/dicomweb/studies/${study.studyInstanceUid}`;
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const cache = useRef<Map<string, ParsedSlice>>(new Map());
  const inflight = useRef<Map<string, Promise<ParsedSlice>>>(new Map());
  const initializedWindow = useRef(false);
  const [series, setSeries] = useState<DicomJson[]>([]);
  const [seriesUid, setSeriesUid] = useState('');
  const [instances, setInstances] = useState<DicomJson[]>([]);
  const [slice, setSlice] = useState(0);
  const [currentSlice, setCurrentSlice] = useState<ParsedSlice | null>(null);
  const [cachedCount, setCachedCount] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [wc, setWc] = useState(40); const [ww, setWw] = useState(400);
  const [zoom, setZoom] = useState(1); const [pan, setPan] = useState({ x: 0, y: 0 });
  const [ruler, setRuler] = useState(false); const [point, setPoint] = useState<{x: number; y: number} | null>(null);
  const [distance, setDistance] = useState<number | null>(null);
  const [cinePlaying, setCinePlaying] = useState(false);
  const drag = useRef<{x: number; y: number} | null>(null);

  const json = async (url: string, signal: AbortSignal) => {
    const res = await fetch(url, { signal, headers: { Accept: 'application/dicom+json' } });
    if (!res.ok) throw new Error((await res.text()) || `PACS HTTP ${res.status}`);
    return await res.json() as DicomJson[];
  };

  const fetchInstanceSlice = (instance: DicomJson): Promise<ParsedSlice> => {
    const instanceSeries = dicomValue(instance, '0020000E');
    const uid = dicomValue(instance, '00080018');
    const cached = cache.current.get(uid);
    if (cached) return Promise.resolve(cached);
    const existing = inflight.current.get(uid);
    if (existing) return existing;
    const job = (async () => {
      const res = await fetch(`${root}/series/${instanceSeries}/instances/${uid}`, {
        headers: { Accept: 'multipart/related; type="application/dicom"; transfer-syntax=1.2.840.10008.1.2.1' },
      });
      if (!res.ok) throw new Error(await res.text());
      const bytes = dicomPart(new Uint8Array(await res.arrayBuffer()), res.headers.get('content-type') || '');
      const parsed = dcmjs.data.DicomMessage.readFile(Uint8Array.from(bytes).buffer);
      const meta = dcmjs.data.DicomMetaDictionary.naturalizeDataset(parsed.meta);
      const tags = dcmjs.data.DicomMetaDictionary.naturalizeDataset(parsed.dict);
      if (!['1.2.840.10008.1.2', '1.2.840.10008.1.2.1'].includes(meta.TransferSyntaxUID)) throw new Error(`Unsupported transfer syntax ${meta.TransferSyntaxUID}`);
      if (tags.StudyInstanceUID !== study.studyInstanceUid || tags.SOPInstanceUID !== uid || tags.PatientID !== study.patientId) throw new Error('PACS UID/identity mismatch');
      if (Number(tags.SamplesPerPixel) !== 1 || ![8, 16].includes(Number(tags.BitsAllocated)) || !tags.PixelData?.[0]) throw new Error('Unsupported/missing pixel data');
      const width = Number(tags.Columns); const height = Number(tags.Rows);
      const pixels = new DataView(tags.PixelData[0]); const allocated = Number(tags.BitsAllocated);
      const stored = Number(tags.BitsStored); const shift = Number(tags.HighBit) + 1 - stored;
      if (pixels.byteLength < width * height * allocated / 8) throw new Error('Truncated pixel data');
      const count = width * height;
      const hu = new Float32Array(count);
      const mask = (1 << stored) - 1;
      const signed = Number(tags.PixelRepresentation) === 1;
      const signBit = 2 ** (stored - 1);
      const signMax = 2 ** stored;
      const slope = Number(tags.RescaleSlope ?? 1);
      const intercept = Number(tags.RescaleIntercept ?? 0);
      for (let i = 0; i < count; i++) {
        let value = (allocated === 16 ? pixels.getUint16(i * 2, true) : pixels.getUint8(i)) >>> shift;
        value &= mask;
        if (signed && value >= signBit) value -= signMax;
        hu[i] = value * slope + intercept;
      }
      delete tags.PixelData;
      const result: ParsedSlice = {
        tags,
        hu,
        width,
        height,
        invert: tags.PhotometricInterpretation === 'MONOCHROME1',
      };
      cache.current.set(uid, result);
      setCachedCount(cache.current.size);
      return result;
    })().finally(() => {
      inflight.current.delete(uid);
    });
    inflight.current.set(uid, job);
    return job;
  };

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setCinePlaying(false);
      setSlice(s => Math.max(0, Math.min(instances.length - 1, s + (e.deltaY > 0 ? 1 : -1))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [instances.length]);

  useEffect(() => {
    if (!cinePlaying || instances.length <= 1) return;
    const timer = setInterval(() => {
      setSlice(s => (s + 1) % instances.length);
    }, 85);
    return () => clearInterval(timer);
  }, [cinePlaying, instances.length]);

  useEffect(() => {
    const controller = new AbortController();
    json(`${root}/series`, controller.signal).then(items => {
      if (!items.length) throw new Error('No series available in archive');
      setSeries(items); setSeriesUid(dicomValue(items[0], '0020000E'));
    }).catch(e => { if (!controller.signal.aborted) { setError(e.message); setLoading(false); } });
    return () => controller.abort();
  }, [root]);

  useEffect(() => {
    if (!seriesUid) return;
    const controller = new AbortController();
    cache.current.clear(); inflight.current.clear(); initializedWindow.current = false;
    setCinePlaying(false);
    setCachedCount(0); setCurrentSlice(null); setError(''); setLoading(true);
    json(`${root}/series/${seriesUid}/metadata`, controller.signal).then(items => {
      const sorted = sortSlices(items); if (!sorted.length) throw new Error('Empty series');
      setInstances(sorted); setSlice(0);
    }).catch(e => { if (!controller.signal.aborted) { setError(e.message); setLoading(false); } });
    return () => controller.abort();
  }, [root, seriesUid]);

  // Background volume preloader: concurrently warms the entire series into memory cache
  useEffect(() => {
    if (!instances.length) return;
    let cancelled = false;
    let cursor = 0;
    const concurrency = Math.min(6, instances.length);
    const worker = async () => {
      while (!cancelled && cursor < instances.length) {
        const idx = cursor++;
        const inst = instances[idx];
        if (!inst) continue;
        const uid = dicomValue(inst, '00080018');
        if (!cache.current.has(uid)) {
          try { await fetchInstanceSlice(inst); } catch { /* handled on active slice */ }
        }
      }
    };
    for (let i = 0; i < concurrency; i++) void worker();
    return () => { cancelled = true; };
  }, [instances, root]);

  useEffect(() => {
    const instance = instances[slice]; if (!instance) return;
    const uid = dicomValue(instance, '00080018');
    const cached = cache.current.get(uid);
    setError(''); setPoint(null); setDistance(null);
    if (cached) {
      setCurrentSlice(cached);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    fetchInstanceSlice(instance).then(parsed => {
      if (!active) return;
      setCurrentSlice(parsed);
      if (!initializedWindow.current) {
        initializedWindow.current = true;
        setWc(Number([parsed.tags.WindowCenter].flat()[0] ?? (study.modality === 'CT' ? 40 : 500)));
        setWw(Number([parsed.tags.WindowWidth].flat()[0] ?? (study.modality === 'CT' ? 400 : 1000)));
      }
      setLoading(false);
    }).catch(e => { if (active) { setError((e as Error).message); setLoading(false); } });
    return () => { active = false; };
  }, [instances, slice, root, study.studyInstanceUid, study.patientId, study.modality]);

  useEffect(() => {
    if (!currentSlice || !canvas.current) return;
    try {
      const { width, height, hu, invert } = currentSlice;
      if (canvas.current.width !== width) canvas.current.width = width;
      if (canvas.current.height !== height) canvas.current.height = height;
      const ctx = canvas.current.getContext('2d')!; const output = ctx.createImageData(width, height);
      const out32 = new Uint32Array(output.data.buffer);
      const count = width * height;
      for (let i = 0; i < count; i++) {
        let gray = windowPixel(hu[i], wc, ww);
        if (invert) gray = 255 - gray;
        out32[i] = (255 << 24) | (gray << 16) | (gray << 8) | gray;
      }
      ctx.putImageData(output, 0, 0);
    } catch (e) { setError((e as Error).message); }
  }, [currentSlice, wc, ww]);

  const image = currentSlice?.tags ?? null;
  const spacing = image?.PixelSpacing as number[] | undefined;
  const spacingValid = spacing?.length === 2 && spacing.every(v => Number.isFinite(Number(v)) && Number(v) > 0);
  const pos = image?.ImagePositionPatient as number[] | undefined;
  const zCoord = Array.isArray(pos) && pos.length === 3 && Number.isFinite(Number(pos[2])) ? `${Number(pos[2]).toFixed(1)} mm` : null;
  const presets = WINDOW_PRESETS.filter(p => p.modalities.includes(study.modality));

  return (
    <Overlay kind="modal" label="Real DICOM archive viewer" onClose={onClose}>
      <OverlayHeader
        title={`${study.examType} — 3D Image Viewer`}
        subtitle={`Patient ${study.patientId} · ${instances.length} ${instances.length === 1 ? 'slice' : 'slices'}`}
        onClose={onClose}
        closeLabel="Close archive viewer"
      />
      <div className="stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <label className="row" style={{ gap: 8 }}>
            <strong>Series</strong>
            <select
              className="ui-input"
              value={seriesUid}
              onChange={e => { setInstances([]); setSeriesUid(e.target.value); }}
            >
              {series.map(s => (
                <option key={dicomValue(s, '0020000E')} value={dicomValue(s, '0020000E')}>
                  {dicomValue(s, '0008103E') || dicomValue(s, '0020000E')}
                </option>
              ))}
            </select>
          </label>
          <div className="row" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12 }}>Window Presets:</span>
            {presets.map(preset => (
              <button
                key={preset.label}
                type="button"
                className={wc === preset.wc && ww === preset.ww ? 'filter-chip active' : 'filter-chip'}
                onClick={() => { setWc(preset.wc); setWw(preset.ww); }}
              >
                {preset.label}
              </button>
            ))}
            {image && (
              <button
                type="button"
                className="filter-chip"
                onClick={() => {
                  setWc(Number([image.WindowCenter].flat()[0] ?? (study.modality === 'CT' ? 40 : 500)));
                  setWw(Number([image.WindowWidth].flat()[0] ?? (study.modality === 'CT' ? 400 : 1000)));
                }}
              >
                DICOM Tag Default
              </button>
            )}
          </div>
        </div>

        {error && <div role="alert" className="ui-panel" style={{ color: '#ef4444' }}>{error}</div>}

        <div
          ref={viewport}
          style={{
            position: 'relative',
            background: '#050a10',
            height: 440,
            borderRadius: 10,
            border: '1px solid #1e293b',
            overflow: 'hidden',
            display: 'grid',
            placeItems: 'center',
            touchAction: 'none',
          }}
        >
          {image && (
            <>
              <div className="viewer-hud viewer-hud-tl">
                <div><strong>{image.PatientName || study.patientId}</strong> · {study.patientId}</div>
                <div>{study.modality} · {study.id} {study.accessionNumber ? `· ${study.accessionNumber}` : ''}</div>
                <div>{image.SeriesDescription || 'Authorized DICOM Series'}</div>
              </div>
              <div className="viewer-hud viewer-hud-tr">
                <div>Matrix: {image.Columns} × {image.Rows} ({image.BitsStored || image.BitsAllocated}-bit)</div>
                {zCoord && <div>Slice Z: {zCoord}</div>}
                <div>
                  {loading
                    ? 'Retrieving archive pixels…'
                    : instances.length > 1 && cachedCount < instances.length
                      ? `Buffering volume ${cachedCount}/${instances.length}…`
                      : `Volume buffered (${cachedCount || 1}/${instances.length || 1} slices)`}
                </div>
              </div>
              <div className="viewer-hud" style={{ bottom: 10, left: 12 }}>
                <div><strong>Slice {slice + 1} / {instances.length}</strong> · WC {wc} / WW {ww} · Zoom {Math.round(zoom * 100)}%</div>
              </div>
            </>
          )}
          {loading && !image && (
            <span
              role="status"
              style={{
                position: 'absolute',
                top: 10,
                right: 12,
                zIndex: 2,
                fontSize: 12,
                padding: '3px 8px',
                borderRadius: 999,
                background: 'rgba(15, 23, 42, 0.78)',
                color: '#e2e8f0',
              }}
            >
              Retrieving archive pixels…
            </span>
          )}
          <canvas
            ref={canvas}
            style={{
              display: image && !error ? 'block' : 'none',
              height: '92%',
              width: 'auto',
              maxWidth: '96%',
              maxHeight: '92%',
              imageRendering: image && Number(image.Columns) < 128 ? 'pixelated' : 'auto',
              aspectRatio: image
                ? `${image.Columns * (spacingValid ? Number(spacing![1]) : 1)} / ${image.Rows * (spacingValid ? Number(spacing![0]) : 1)}`
                : undefined,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              cursor: ruler ? 'crosshair' : 'grab',
            }}
            onPointerDown={e => {
              if (ruler && spacingValid) {
                const rect = e.currentTarget.getBoundingClientRect();
                const next = {
                  x: (e.clientX - rect.left) * e.currentTarget.width / rect.width,
                  y: (e.clientY - rect.top) * e.currentTarget.height / rect.height,
                };
                if (point) {
                  setDistance(measurementMm(next.x - point.x, next.y - point.y, spacing!.map(Number)));
                  setPoint(null);
                } else {
                  setPoint(next);
                  setDistance(null);
                }
              } else {
                drag.current = { x: e.clientX, y: e.clientY };
                e.currentTarget.setPointerCapture(e.pointerId);
              }
            }}
            onPointerMove={e => {
              if (drag.current) {
                const dx = e.clientX - drag.current.x;
                const dy = e.clientY - drag.current.y;
                setPan(p => ({ x: p.x + dx, y: p.y + dy }));
                drag.current = { x: e.clientX, y: e.clientY };
              }
            }}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
          />
        </div>

        <div className="row" style={{ justifyContent: 'space-between' }}>
          <label className="row" style={{ flex: 1, gap: 10 }}>
            <strong>Slice {slice + 1}/{instances.length}</strong>
            <input
              aria-label="Slice"
              style={{ flex: 1 }}
              type="range"
              min={0}
              max={Math.max(0, instances.length - 1)}
              value={slice}
              onChange={e => {
                setCinePlaying(false);
                setSlice(Number(e.target.value));
              }}
            />
          </label>
          {instances.length > 1 && (
            <Button
              size="sm"
              variant={cinePlaying ? 'primary' : 'default'}
              onClick={() => setCinePlaying(p => !p)}
            >
              {cinePlaying ? <Pause size={13} /> : <Play size={13} />}
              {cinePlaying ? 'Pause Cine' : 'Play 3D Sequence'}
            </Button>
          )}
        </div>

        <div className="row">
          <label className="row" style={{ gap: 6 }}>
            Window center
            <input
              className="ui-input"
              style={{ width: 96 }}
              aria-label="Window center"
              type="number"
              value={wc}
              onChange={e => setWc(Number(e.target.value))}
            />
          </label>
          <label className="row" style={{ gap: 6 }}>
            Window width
            <input
              className="ui-input"
              style={{ width: 96 }}
              aria-label="Window width"
              type="number"
              min={1}
              value={ww}
              onChange={e => setWw(Math.max(1, Number(e.target.value)))}
            />
          </label>
          <label className="row" style={{ gap: 6 }}>
            Zoom
            <input
              aria-label="Zoom"
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              value={zoom}
              onChange={e => setZoom(Number(e.target.value))}
            />
          </label>
        </div>

        <div className="row">
          <Button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>Reset view</Button>
          <Button disabled={!spacingValid} onClick={() => { setRuler(!ruler); setPoint(null); }}>
            Measure two points {ruler ? '(active)' : ''}
          </Button>
          <Badge tone={distance !== null ? 'ok' : 'neutral'}>
            {point
              ? 'Choose the second point'
              : distance !== null
                ? `${distance.toFixed(2)} mm (image plane)`
                : spacingValid
                  ? 'PixelSpacing calibrated'
                  : 'No valid PixelSpacing: measurement disabled'}
          </Badge>
        </div>
        <small className="muted">
          Scroll with your mouse wheel or use the Slice slider / Play 3D Sequence button to move through the scan.
        </small>
      </div>
    </Overlay>
  );
}

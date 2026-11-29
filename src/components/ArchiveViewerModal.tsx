import { useEffect, useRef, useState } from 'react';
import dcmjs from 'dcmjs';
import type { Study } from '../../shared/domain';
import { dicomValue, measurementMm, sortSlices, windowPixel, type DicomJson } from '../../shared/dicomGeometry';
import { Button, Overlay, OverlayHeader } from '../ui';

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
export function ArchiveViewerModal({ study, baseUrl, onClose }: { study: Study; baseUrl: string; onClose: () => void }) {
  const root = `${baseUrl}/api/dicomweb/studies/${study.studyInstanceUid}`;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [series, setSeries] = useState<DicomJson[]>([]);
  const [seriesUid, setSeriesUid] = useState('');
  const [instances, setInstances] = useState<DicomJson[]>([]);
  const [slice, setSlice] = useState(0);
  const [image, setImage] = useState<Record<string, any> | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [wc, setWc] = useState(40); const [ww, setWw] = useState(400);
  const [zoom, setZoom] = useState(1); const [pan, setPan] = useState({ x: 0, y: 0 });
  const [ruler, setRuler] = useState(false); const [point, setPoint] = useState<{x: number; y: number} | null>(null);
  const [distance, setDistance] = useState<number | null>(null);
  const drag = useRef<{x: number; y: number} | null>(null);
  const json = async (url: string, signal: AbortSignal) => {
    const res = await fetch(url, { signal, headers: { Accept: 'application/dicom+json' } });
    if (!res.ok) throw new Error((await res.text()) || `PACS HTTP ${res.status}`);
    return await res.json() as DicomJson[];
  };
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
    const controller = new AbortController(); setImage(null); setError(''); setLoading(true);
    json(`${root}/series/${seriesUid}/metadata`, controller.signal).then(items => {
      const sorted = sortSlices(items); if (!sorted.length) throw new Error('Empty series');
      setInstances(sorted); setSlice(0);
    }).catch(e => { if (!controller.signal.aborted) { setError(e.message); setLoading(false); } });
    return () => controller.abort();
  }, [root, seriesUid]);
  useEffect(() => {
    const instance = instances[slice]; if (!instance) return;
    const controller = new AbortController(); setLoading(true); setError(''); setImage(null); setPoint(null); setDistance(null);
    (async () => {
      const instanceSeries = dicomValue(instance, '0020000E');
      const uid = dicomValue(instance, '00080018');
      const res = await fetch(`${root}/series/${instanceSeries}/instances/${uid}`, { signal: controller.signal,
        headers: { Accept: 'multipart/related; type="application/dicom"; transfer-syntax=1.2.840.10008.1.2.1' } });
      if (!res.ok) throw new Error(await res.text());
      const bytes = dicomPart(new Uint8Array(await res.arrayBuffer()), res.headers.get('content-type') || '');
      const parsed = dcmjs.data.DicomMessage.readFile(Uint8Array.from(bytes).buffer);
      const meta = dcmjs.data.DicomMetaDictionary.naturalizeDataset(parsed.meta);
      const tags = dcmjs.data.DicomMetaDictionary.naturalizeDataset(parsed.dict);
      if (!['1.2.840.10008.1.2', '1.2.840.10008.1.2.1'].includes(meta.TransferSyntaxUID)) throw new Error(`Unsupported transfer syntax ${meta.TransferSyntaxUID}`);
      if (tags.StudyInstanceUID !== study.studyInstanceUid || tags.SOPInstanceUID !== uid || tags.PatientID !== study.patientId) throw new Error('PACS UID/identity mismatch');
      if (Number(tags.SamplesPerPixel) !== 1 || ![8,16].includes(Number(tags.BitsAllocated)) || !tags.PixelData?.[0]) throw new Error('Unsupported/missing pixel data');
      if (controller.signal.aborted) return;
      setImage(tags);
      if (slice === 0) { setWc(Number([tags.WindowCenter].flat()[0] ?? (study.modality === 'CT' ? 40 : 500))); setWw(Number([tags.WindowWidth].flat()[0] ?? (study.modality === 'CT' ? 400 : 1000))); }
      setLoading(false);
    })().catch(e => { if (!controller.signal.aborted) { setError(e.message); setLoading(false); } });
    return () => controller.abort();
  }, [instances, slice, root, study.studyInstanceUid, study.patientId, study.modality]);
  useEffect(() => {
    if (!image || !canvas.current) return;
    try {
      const width = Number(image.Columns); const height = Number(image.Rows);
      canvas.current.width = width; canvas.current.height = height;
      const ctx = canvas.current.getContext('2d')!; const output = ctx.createImageData(width, height);
      const pixels = new DataView(image.PixelData[0]); const allocated = Number(image.BitsAllocated);
      const stored = Number(image.BitsStored); const shift = Number(image.HighBit) + 1 - stored;
      if (pixels.byteLength < width * height * allocated / 8) throw new Error('Truncated pixel data');
      for (let i = 0; i < width * height; i++) {
        let value = (allocated === 16 ? pixels.getUint16(i * 2, true) : pixels.getUint8(i)) >>> shift;
        value &= (1 << stored) - 1;
        if (Number(image.PixelRepresentation) === 1 && value >= 2 ** (stored - 1)) value -= 2 ** stored;
        value = value * Number(image.RescaleSlope ?? 1) + Number(image.RescaleIntercept ?? 0);
        let gray = windowPixel(value, wc, ww); if (image.PhotometricInterpretation === 'MONOCHROME1') gray = 255 - gray;
        output.data.set([gray, gray, gray, 255], i * 4);
      }
      ctx.putImageData(output, 0, 0);
    } catch (e) { setError((e as Error).message); }
  }, [image, wc, ww]);
  const spacing = image?.PixelSpacing as number[] | undefined;
  const spacingValid = spacing?.length === 2 && spacing.every(v => Number.isFinite(Number(v)) && Number(v) > 0);
  return <Overlay kind="modal" label="Real DICOM archive viewer" onClose={onClose}>
    <OverlayHeader title={`${study.examType} — PACS`} subtitle={`Real DICOM pixels · ${study.studyInstanceUid}`} onClose={onClose} closeLabel="Close archive viewer" />
    <div className="stack">
      <label>Series <select value={seriesUid} onChange={e => { setInstances([]); setSeriesUid(e.target.value); }}>
        {series.map(s => <option key={dicomValue(s, '0020000E')} value={dicomValue(s, '0020000E')}>{dicomValue(s, '0008103E') || dicomValue(s, '0020000E')}</option>)}
      </select></label>
      {error && <div role="alert" className="ui-panel" style={{ color: '#ef4444' }}>{error}</div>}
      {loading && <p role="status">Retrieving archive pixels…</p>}
      <div style={{ background: '#000', height: 440, overflow: 'hidden', display: 'grid', placeItems: 'center', touchAction: 'none' }}
        onWheel={e => { setSlice(s => Math.max(0, Math.min(instances.length - 1, s + (e.deltaY > 0 ? 1 : -1)))); }}>
        <canvas ref={canvas} style={{ display: image && !error ? 'block' : 'none', maxWidth: '100%', maxHeight: '100%',
          aspectRatio: image ? `${image.Columns * (spacingValid ? Number(spacing![1]) : 1)} / ${image.Rows * (spacingValid ? Number(spacing![0]) : 1)}` : undefined,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, cursor: ruler ? 'crosshair' : 'grab' }}
          onPointerDown={e => {
            if (ruler && spacingValid) {
              const rect = e.currentTarget.getBoundingClientRect();
              const next = { x: (e.clientX - rect.left) * e.currentTarget.width / rect.width, y: (e.clientY - rect.top) * e.currentTarget.height / rect.height };
              if (point) { setDistance(measurementMm(next.x - point.x, next.y - point.y, spacing!.map(Number))); setPoint(null); }
              else { setPoint(next); setDistance(null); }
            } else { drag.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }
          }} onPointerMove={e => { if (drag.current) { const dx = e.clientX - drag.current.x; const dy = e.clientY - drag.current.y; setPan(p => ({x: p.x + dx, y: p.y + dy})); drag.current = {x: e.clientX, y: e.clientY}; } }}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
      </div>
      <label>Slice {slice + 1}/{instances.length} <input aria-label="Slice" type="range" min={0} max={Math.max(0, instances.length - 1)} value={slice} onChange={e => setSlice(Number(e.target.value))} /></label>
      <div className="row">
        <label>Window center <input aria-label="Window center" type="number" value={wc} onChange={e => setWc(Number(e.target.value))} /></label>
        <label>Window width <input aria-label="Window width" type="number" min={1} value={ww} onChange={e => setWw(Math.max(1, Number(e.target.value)))} /></label>
        <label>Zoom <input aria-label="Zoom" type="range" min={0.25} max={4} step={0.05} value={zoom} onChange={e => setZoom(Number(e.target.value))} /></label>
      </div>
      <div className="row"><Button onClick={() => { setZoom(1); setPan({x:0,y:0}); }}>Reset view</Button>
        <Button disabled={!spacingValid} onClick={() => { setRuler(!ruler); setPoint(null); }}>Measure two points {ruler ? '(active)' : ''}</Button>
        <span>{point ? 'Choose the second point' : distance !== null ? `${distance.toFixed(2)} mm (image plane)` : spacingValid ? 'PixelSpacing calibrated' : 'No valid PixelSpacing: measurement disabled'}</span>
      </div>
      <small>Pixels from Orthanc WADO-RS [RAD-107]. Geometry sorting, signed pixel interpretation, rescale and DICOM windowing. Educational viewer; classic uncompressed monochrome CT/MR only.</small>
    </div>
  </Overlay>;
}

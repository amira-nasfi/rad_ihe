import { useEffect, useRef, useState } from 'react';
import { Flag, RotateCcw, Ruler, Sliders } from 'lucide-react';
import type { Modality, Patient, Study } from '../../shared/domain';
import { Badge, Button, Overlay, OverlayHeader, Tabs } from '../ui';

export type KeyImageNoteItem = {
  id: string;
  slice: number;
  title: string;
  comment: string;
  createdAt: string;
};

type MeasurementLine = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  mm: number;
};

const WL_PRESETS: Array<{ label: string; wc: number; ww: number }> = [
  { label: 'Standard View', wc: 1050, ww: 1600 },
  { label: 'Soft Tissue', wc: 1080, ww: 750 },
  { label: 'Bone / High Contrast', wc: 1550, ww: 2200 },
  { label: 'Wide Range', wc: 1200, ww: 3200 },
];

function sampleSyntheticPhantom(modality: Modality, x: number, y: number, w: number, h: number, slice: number): number {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w * 0.36;
  const ry = h * 0.42;
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  const d = dx * dx + dy * dy;
  const zShift = (slice - 4) * 3.5;

  if (d > 1.0) return 50;
  if (d > 0.87) {
    return modality === 'CT' ? 1980 : modality === 'MR' ? 880 : 1750;
  }
  const wave = Math.sin((x + zShift) * 0.11) * Math.cos((y - zShift) * 0.11);
  const base = modality === 'CT' ? 1060 : modality === 'MR' ? 1240 : 1120;
  let val = base + wave * 240;

  const radius = 14 + Math.abs(4 - slice) * 1.6;
  const l1 = Math.hypot(x - (cx - 26), y - (cy - 10 + zShift * 0.4));
  const l2 = Math.hypot(x - (cx + 26), y - (cy - 10 + zShift * 0.4));
  if (l1 < radius || l2 < radius) {
    val = modality === 'CT' ? 420 : modality === 'MR' ? 1880 : 620;
  }
  if (slice >= 3 && slice <= 6) {
    const targetDist = Math.hypot(x - (cx + 34), y - (cy + 28));
    if (targetDist < 11) {
      val = modality === 'CT' ? 1520 : modality === 'MR' ? 1960 : 1620;
    }
  }
  return val;
}

export function DicomViewerModal({
  study,
  patient,
  onRejectStudy,
  onClose,
}: {
  study: Study;
  patient?: Patient;
  onRejectStudy?: (reasonCode: string, reasonTitle: string, comment: string) => void;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [activeTab, setActiveTab] = useState('viewport');
  const [slice, setSlice] = useState(4);
  const [wc, setWc] = useState(1050);
  const [ww, setWw] = useState(1600);
  const [zoom, setZoom] = useState(1);
  const [invert, setInvert] = useState(false);
  const [measureMode, setMeasureMode] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [measurements, setMeasurements] = useState<MeasurementLine[]>([]);
  const [notes, setNotes] = useState<KeyImageNoteItem[]>([]);
  const [noteTitle, setNoteTitle] = useState('For Referring Physician');
  const [noteComment, setNoteComment] = useState('');
  const [rejectReason, setRejectReason] = useState('113001|Rejected for Quality Reasons');
  const [rejectComment, setRejectComment] = useState('');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const img = ctx.createImageData(w, h);
    const low = wc - ww / 2;
    const high = wc + ww / 2;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const raw = sampleSyntheticPhantom(study.modality, x, y, w, h, slice);
        let norm = ((raw - low) / Math.max(1, high - low)) * 255;
        norm = Math.max(0, Math.min(255, norm));
        if (invert) norm = 255 - norm;
        const idx = (y * w + x) * 4;
        img.data[idx] = norm;
        img.data[idx + 1] = norm;
        img.data[idx + 2] = norm;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    ctx.strokeStyle = '#38e4ae';
    ctx.fillStyle = '#38e4ae';
    ctx.lineWidth = 2;
    ctx.font = '12px monospace';
    for (const m of measurements) {
      ctx.beginPath();
      ctx.moveTo(m.x1, m.y1);
      ctx.lineTo(m.x2, m.y2);
      ctx.stroke();
      ctx.fillText(`${m.mm.toFixed(1)} mm`, (m.x1 + m.x2) / 2 + 6, (m.y1 + m.y2) / 2 - 4);
    }

    ctx.fillStyle = invert ? '#101f34' : '#8ce5ed';
    ctx.font = '11px monospace';
    ctx.fillText('SYNTHETIC ILLUSTRATION · NON-DIAGNOSTIC', 12, h - 10);
  }, [study.modality, slice, wc, ww, invert, measurements]);

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!measureMode || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvasRef.current.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvasRef.current.height;
    if (!dragStart) {
      setDragStart({ x, y });
    } else {
      const pxDist = Math.hypot(x - dragStart.x, y - dragStart.y);
      const mm = pxDist * 0.65;
      setMeasurements((prev) => [...prev, { x1: dragStart.x, y1: dragStart.y, x2: x, y2: y, mm }]);
      setDragStart(null);
    }
  }

  function addKeyImageNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteComment.trim()) return;
    setNotes((prev) => [
      {
        id: `KIN-${Date.now()}`,
        slice,
        title: noteTitle,
        comment: noteComment.trim(),
        createdAt: new Date().toLocaleTimeString(),
      },
      ...prev,
    ]);
    setNoteComment('');
  }

  return (
    <Overlay kind="modal" label="Study Viewer" onClose={onClose}>
      <OverlayHeader
        eyebrow={
          <div className="row" style={{ gap: 8, marginBottom: 4 }}>
            <Badge tone="brand">SYNTHETIC · NON-DIAGNOSTIC</Badge>
          </div>
        }
        title={`${study.examType} · ${study.id}`}
        subtitle={`${patient?.name ?? study.patientId} · ${study.acquiredAt ? new Date(study.acquiredAt).toLocaleString() : 'Archived Study'}`}
        onClose={onClose}
        closeLabel="Close viewer"
      />

      <Tabs
        label="Viewer sections"
        active={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'viewport', label: 'Image Review' },
          { id: 'kin', label: `Bookmarked Slices & Notes (${notes.length})` },
          ...(onRejectStudy ? [{ id: 'quality', label: 'Quality & Rejection' }] : []),
        ]}
      />

      {activeTab === 'viewport' && (
        <div className="viewer-layout">
          <div
            className="viewer-stage"
            onWheel={(e) => {
              e.preventDefault();
              setSlice((s) => Math.max(1, Math.min(9, s + (e.deltaY > 0 ? 1 : -1))));
            }}
          >
            <div className="viewer-hud viewer-hud-tl mono">
              <div>{patient?.name ?? study.patientId}</div>
              <div>{study.examType}</div>
            </div>
            <div className="viewer-hud viewer-hud-tr mono">
              <div>Slice: {slice} / 9</div>
              <div>Zoom: {zoom.toFixed(1)}×</div>
            </div>
            <canvas
              ref={canvasRef}
              width={320}
              height={320}
              onClick={handleCanvasClick}
              style={{
                transform: `scale(${zoom})`,
                cursor: measureMode ? 'crosshair' : 'grab',
              }}
              aria-label="Synthetic study canvas"
            />
          </div>

          <div className="viewer-controls stack">
            <div className="row">
              <span className="eyebrow"><Sliders size={13} /> Contrast Presets</span>
              {WL_PRESETS.map((p) => (
                <Button key={p.label} size="sm" onClick={() => { setWc(p.wc); setWw(p.ww); }}>
                  {p.label}
                </Button>
              ))}
            </div>

            <div className="viewer-sliders">
              <label className="ui-field">
                <span>Slice ({slice} / 9)</span>
                <input type="range" min={1} max={9} step={1} value={slice} onChange={(e) => setSlice(+e.target.value)} />
              </label>
              <label className="ui-field">
                <span>Brightness / Center</span>
                <input type="range" min={200} max={2200} step={25} value={wc} onChange={(e) => setWc(+e.target.value)} />
              </label>
              <label className="ui-field">
                <span>Contrast / Width</span>
                <input type="range" min={200} max={3500} step={50} value={ww} onChange={(e) => setWw(+e.target.value)} />
              </label>
              <label className="ui-field">
                <span>Zoom ({zoom.toFixed(1)}×)</span>
                <input type="range" min={0.6} max={2.2} step={0.1} value={zoom} onChange={(e) => setZoom(+e.target.value)} />
              </label>
            </div>

            <div className="row">
              <Button variant={invert ? 'primary' : 'default'} size="sm" onClick={() => setInvert(!invert)}>
                Invert Colors
              </Button>
              <Button variant={measureMode ? 'primary' : 'default'} size="sm" onClick={() => { setMeasureMode(!measureMode); setDragStart(null); }}>
                <Ruler size={14} /> {measureMode ? (dragStart ? 'Click second point...' : 'Click start point...') : 'Measure Distance'}
              </Button>
              {measurements.length > 0 && (
                <Button size="sm" variant="ghost" onClick={() => setMeasurements([])}>
                  Clear measurements ({measurements.length})
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setWc(1050);
                  setWw(1600);
                  setZoom(1);
                  setInvert(false);
                  setMeasurements([]);
                }}
              >
                <RotateCcw size={14} /> Reset View
              </Button>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'kin' && (
        <div className="stack">
          <p>
            Bookmark key slices in this study and attach an observation note for referring clinicians or teaching review.
          </p>
          <form className="ui-form" onSubmit={addKeyImageNote}>
            <label className="ui-field">
              <span>Note Category</span>
              <select value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)}>
                <option>For Referring Physician</option>
                <option>For Teaching File</option>
                <option>Quality Issue / Artifact</option>
                <option>For Conference Review</option>
              </select>
            </label>
            <label className="ui-field" data-wide>
              <span>Comment (Slice #{slice})</span>
              <input
                value={noteComment}
                onChange={(e) => setNoteComment(e.target.value)}
                placeholder="Write a teaching note for this slice..."
                required
              />
            </label>
            <Button type="submit" variant="primary">
              <Flag size={14} /> Bookmark Slice #{slice}
            </Button>
          </form>

          {notes.length === 0 ? (
            <p className="muted">No slices bookmarked for this study yet.</p>
          ) : (
            <div className="stack">
              {notes.map((n) => (
                <div key={n.id} className="ui-panel" style={{ padding: 14 }}>
                  <div className="row">
                    <Badge tone="brand">Slice #{n.slice}</Badge>
                    <strong>{n.title}</strong>
                    <span className="spacer" />
                    <small className="muted">{n.createdAt}</small>
                    <Button size="sm" onClick={() => { setSlice(n.slice); setActiveTab('viewport'); }}>
                      Jump to slice
                    </Button>
                  </div>
                  <p style={{ marginTop: 6 }}>{n.comment}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'quality' && onRejectStudy && (
        <div className="stack">
          <p>
            If an acquired image has severe motion artifacts, positioning errors, or was acquired under the wrong worklist entry, reject it from clinical use with a documented reason.
          </p>
          <form
            className="ui-form"
            onSubmit={(e) => {
              e.preventDefault();
              const [code, title] = rejectReason.split('|');
              onRejectStudy(code, title, rejectComment || title);
              onClose();
            }}
          >
            <label className="ui-field">
              <span>Rejection Reason</span>
              <select value={rejectReason} onChange={(e) => setRejectReason(e.target.value)}>
                <option value="113001|Rejected for Quality Reasons">Rejected for Quality Reasons (Motion / Artifact)</option>
                <option value="113037|Rejected for Patient Safety Reasons">Rejected for Patient Safety Reasons</option>
                <option value="113038|Incorrect Modality Worklist Entry">Incorrect Modality Worklist Entry Selected</option>
                <option value="113039|Data Retention Policy Expired">Data Retention Policy Expired</option>
              </select>
            </label>
            <label className="ui-field" data-wide>
              <span>Quality Note</span>
              <input
                value={rejectComment}
                onChange={(e) => setRejectComment(e.target.value)}
                placeholder="Explain why this image set is being rejected..."
                required
              />
            </label>
            <Button type="submit" variant="danger">
              Reject Study
            </Button>
          </form>
        </div>
      )}
    </Overlay>
  );
}

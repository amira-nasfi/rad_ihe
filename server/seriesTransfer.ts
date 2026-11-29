import dcmjsDimse from 'dcmjs-dimse';
import { join } from 'node:path';
import type { Patient, Study } from '../shared/domain';
import type { DicomNetworkConfig, DicomServiceHub } from './dicomHub';
import { archiveInstances } from './orthanc';
import { dicomDataRoot, listSeries, prepareSeries, type PreparedSeries } from './realDicom';
import { readJson, writeJsonAtomic } from './stateStore';

export type TransferProgress = { expected: number; accepted: number; refused: number; remaining: number;
  verified: number; prepared: PreparedSeries; responses: Array<{ sopInstanceUid: string; status: number }> };
export function getPrepared(study: Study): PreparedSeries {
  const prepared = readJson<PreparedSeries | null>(join(dicomDataRoot(), 'prepared', study.studyInstanceUid, 'manifest.json'), () => null);
  if (!prepared) throw new Error('No validated source attached. Use Network & IHE > Real CT/MR data.');
  return prepared;
}
export function attachSeries(study: Study, patient: Patient, sourceId: string) {
  if (!['REQUESTED', 'SCHEDULED'].includes(study.status)) throw new Error('Attach data before acquisition.');
  const source = listSeries().find(s => s.id === sourceId);
  if (!source) throw new Error('Unknown validated source series.');
  return prepareSeries(source, study, patient);
}
export async function transferSeries(study: Study, patient: Patient, cfg: DicomNetworkConfig): Promise<TransferProgress> {
  if (cfg.pacsTargetMode !== 'orthanc') throw new Error('Real-series workflow requires Orthanc.');
  const prepared = getPrepared(study);
  if (prepared.patientId !== patient.id || prepared.issuer !== patient.issuer) throw new Error('Prepared series identity mismatch.');
  let archive: Awaited<ReturnType<typeof archiveInstances>> = [];
  // QIDO existence check: 404 here means a new study, never a silent transport fallback.
  const { orthancRequest } = await import('./orthanc');
  const qido = await orthancRequest(cfg, `/dicom-web/studies?StudyInstanceUID=${study.studyInstanceUid}`, { headers: { Accept: 'application/dicom+json' } });
  if ((await qido.json() as unknown[]).length) archive = await archiveInstances(cfg, study.studyInstanceUid);
  if (archive.some(i => i.patientId !== patient.id || i.issuer !== patient.issuer)) throw new Error('Conflicting patient identity already present in archive. No instances sent.');
  const already = new Set(prepared.instances.filter(i => archive.some(a => a.sopInstanceUid === i.sopInstanceUid && a.sopClassUid === i.sopClassUid)).map(i => i.sopInstanceUid));
  const progress: TransferProgress = { expected: prepared.instances.length, accepted: already.size, refused: 0,
    remaining: prepared.instances.filter(i => !already.has(i.sopInstanceUid)).length, verified: 0, prepared, responses: [] };
  const progressPath = join(dicomDataRoot(), 'prepared', study.studyInstanceUid, 'transfer.json');
  writeJsonAtomic(progressPath, progress);
  for (const instance of prepared.instances) {
    if (already.has(instance.sopInstanceUid)) continue;
    const status = await new Promise<number>((resolve, reject) => {
      const client = new dcmjsDimse.Client(); const request = new dcmjsDimse.requests.CStoreRequest(instance.file);
      let status = -1;
      request.on('response', response => { status = response.getStatus(); });
      client.on('networkError', reject); client.on('closed', () => resolve(status));
      client.addRequest(request); client.send(cfg.orthancHost, cfg.orthancDicomPort, 'RADFLOW_SCU', cfg.orthancAeTitle,
        { connectTimeout: cfg.connectTimeoutMs, associationTimeout: cfg.associationTimeoutMs, pduTimeout: cfg.pduTimeoutMs });
    });
    progress.responses.push({ sopInstanceUid: instance.sopInstanceUid, status });
    if (status === 0) { progress.accepted++; progress.remaining--; } else progress.refused++;
    writeJsonAtomic(progressPath, progress);
  }
  archive = await archiveInstances(cfg, study.studyInstanceUid);
  if (archive.some(i => i.patientId !== patient.id || i.issuer !== patient.issuer)) throw new Error('Archive identity does not match prescription.');
  progress.verified = prepared.instances.filter(i => archive.some(a => a.sopInstanceUid === i.sopInstanceUid && a.sopClassUid === i.sopClassUid)).length;
  writeJsonAtomic(progressPath, progress);
  return progress;
}
export async function commitSeries(study: Study, patient: Patient, cfg: DicomNetworkConfig, hub: DicomServiceHub) {
  const prepared = getPrepared(study);
  const archive = await archiveInstances(cfg, study.studyInstanceUid);
  if (prepared.instances.some(i => !archive.some(a => a.sopInstanceUid === i.sopInstanceUid && a.sopClassUid === i.sopClassUid && a.patientId === patient.id && a.issuer === patient.issuer))) {
    throw new Error('Commit blocked: archive has missing instances or conflicting identity.');
  }
  return hub.sendStorageCommitment(study, prepared.instances[0].sopClassUid, prepared.instances[0].sopInstanceUid, prepared.instances);
}

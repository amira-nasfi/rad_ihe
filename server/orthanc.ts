import type { DicomNetworkConfig } from './dicomHub';

export async function orthancRequest(config: DicomNetworkConfig, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (process.env.ORTHANC_USER && process.env.ORTHANC_PASSWORD) {
    headers.set('Authorization', `Basic ${Buffer.from(`${process.env.ORTHANC_USER}:${process.env.ORTHANC_PASSWORD}`).toString('base64')}`);
  }
  let response: Response;
  try {
    response = await fetch(`${config.orthancHttpUrl.replace(/\/$/, '')}${path}`, {
      ...init, headers, signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    throw new Error(`PACS Orthanc unavailable: ${(error as Error).message}`);
  }
  if (!response.ok) throw new Error(`Orthanc ${path}: HTTP ${response.status} ${await response.text()}`);
  return response;
}

export async function archiveInstances(config: DicomNetworkConfig, studyUid: string): Promise<Array<{ sopClassUid: string; sopInstanceUid: string; seriesInstanceUid: string; patientId: string; issuer: string }>> {
  const response = await orthancRequest(config, `/dicom-web/studies/${encodeURIComponent(studyUid)}/metadata`, {
    headers: { Accept: 'application/dicom+json' },
  });
  const items = await response.json() as Array<Record<string, { Value?: string[] }>>;
  const value = (item: typeof items[number], tag: string) => item[tag]?.Value?.[0] ?? '';
  return items.map(item => ({ sopClassUid: value(item, '00080016'), sopInstanceUid: value(item, '00080018'),
    seriesInstanceUid: value(item, '0020000E'), patientId: value(item, '00100020'), issuer: value(item, '00100021') }));
}

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import dcmjs from 'dcmjs';
import type { Patient, Study } from '../shared/domain/types';
import { newUid } from '../shared/domain/ids';
import { readJson, writeJsonAtomic } from './stateStore';

export type Provenance = { source: string; license: string; citation: string; authorized: boolean;
  pixelsReviewed: boolean; completeSeries: boolean; expectedInstances: number; sampleOnly?: boolean };
export type SeriesManifest = { id: string; modality: 'CT' | 'MR'; sourceStudyUid: string; sourceSeriesUid: string;
  provenance: Provenance; instances: Array<{ file: string; sopInstanceUid: string; sopClassUid: string; sha256: string }> };
export type PreparedSeries = { studyUid: string; seriesUid: string; patientId: string; issuer: string;
  sourceId: string; instances: Array<{ file: string; sopInstanceUid: string; sopClassUid: string }> };
export const dicomDataRoot = () => resolve(process.env.RADFLOW_DATA_DIR || '.radflow-data');
const data = dcmjs.data;
export function readDicom(file: string) {
  const bytes = readFileSync(file);
  const parsed = data.DicomMessage.readFile(Uint8Array.from(bytes).buffer);
  return { tags: data.DicomMetaDictionary.naturalizeDataset(parsed.dict),
    meta: data.DicomMetaDictionary.naturalizeDataset(parsed.meta), bytes };
}
function filesIn(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? filesIn(join(path, entry.name)) : [join(path, entry.name)]);
}
const validUid = (value: unknown) => typeof value === 'string' && value.length <= 64 && /^[0-9]+(\.[0-9]+)+$/.test(value);
export function listSeries(): SeriesManifest[] {
  return readJson<SeriesManifest[]>(join(dicomDataRoot(), 'series.json'), () => []);
}
export function importSeries(folder: string, provenance: Provenance): SeriesManifest {
  const referenceSample = provenance.sampleOnly === true && provenance.completeSeries === false;
  if (provenance.authorized !== true || provenance.pixelsReviewed !== true || (!referenceSample && provenance.completeSeries !== true) ||
      !provenance.source || !provenance.license || !provenance.citation || !Number.isInteger(provenance.expectedInstances) ||
      provenance.expectedInstances < (referenceSample ? 1 : 2)) {
    throw new Error('Provide source, license, citation, exact count, authorization and pixel review. Complete series need at least two instances; reference samples must explicitly declare sampleOnly=true and completeSeries=false.');
  }
  const entries = filesIn(resolve(folder)).filter(file => !/\.(json|txt|md)$/i.test(file)).map(file => ({ file, ...readDicom(file) }));
  if (entries.length !== provenance.expectedInstances) throw new Error(`Expected ${provenance.expectedInstances} instances; found ${entries.length}.`);
  const first = entries[0].tags;
  if (!['CT', 'MR'].includes(first.Modality)) throw new Error('Only classic single-frame CT/MR series are supported.');
  const seen = new Set<string>();
  for (const { tags: t, meta } of entries) {
    for (const tag of ['StudyInstanceUID', 'SeriesInstanceUID', 'SOPInstanceUID', 'SOPClassUID']) {
      if (!validUid(t[tag])) throw new Error(`Invalid ${tag}`);
    }
    if (t.StudyInstanceUID !== first.StudyInstanceUID || t.SeriesInstanceUID !== first.SeriesInstanceUID ||
        t.Modality !== first.Modality || t.PatientID !== first.PatientID || t.Rows !== first.Rows || t.Columns !== first.Columns) {
      throw new Error('Inconsistent identity, geometry, modality or study/series UIDs. Import exactly one series.');
    }
    const expectedClass = t.Modality === 'CT' ? '1.2.840.10008.5.1.4.1.1.2' : '1.2.840.10008.5.1.4.1.1.4';
    if (t.SOPClassUID !== expectedClass || Number(t.NumberOfFrames || 1) !== 1) throw new Error('Enhanced/multiframe images are not yet supported.');
    if (!['1.2.840.10008.1.2', '1.2.840.10008.1.2.1'].includes(meta.TransferSyntaxUID)) throw new Error(`Unsupported transfer syntax ${meta.TransferSyntaxUID}; losslessly decompress first.`);
    if (!t.PixelData?.length || ![8, 16].includes(Number(t.BitsAllocated)) || Number(t.SamplesPerPixel) !== 1 ||
        !['MONOCHROME1', 'MONOCHROME2'].includes(t.PhotometricInterpretation)) throw new Error('Missing/unsupported monochrome pixel data.');
    if (!Array.isArray(t.ImagePositionPatient) || !Array.isArray(t.ImageOrientationPatient)) throw new Error('DICOM slice geometry is required.');
    if (t.BurnedInAnnotation === 'YES') throw new Error('BurnedInAnnotation=YES: remove identifying overlays using an approved process before import.');
    if (t.ReferencedImageSequence?.length || t.SourceImageSequence?.length) throw new Error('Referenced/derived images need a reference-aware de-identification pipeline. Import independent original slices.');
    if (seen.has(t.SOPInstanceUID)) throw new Error('Duplicate SOP Instance UID in source.');
    seen.add(t.SOPInstanceUID);
  }
  const id = createHash('sha256').update(entries.map(x => createHash('sha256').update(x.bytes).digest('hex')).sort().join('')).digest('hex').slice(0, 20);
  const destination = join(dicomDataRoot(), 'sources', id);
  mkdirSync(destination, { recursive: true });
  const instances = entries.map(({ bytes, tags }, index) => {
    const file = join(destination, `${index}.dcm`); writeFileSync(file, bytes);
    return { file, sopInstanceUid: tags.SOPInstanceUID as string, sopClassUid: tags.SOPClassUID as string,
      sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  const manifest: SeriesManifest = { id, modality: first.Modality, sourceStudyUid: first.StudyInstanceUID,
    sourceSeriesUid: first.SeriesInstanceUID, provenance, instances };
  writeJsonAtomic(join(dicomDataRoot(), 'series.json'), [...listSeries().filter(x => x.id !== id), manifest]);
  return manifest;
}

// Deliberate allow-list: private tags, dates, free text and source patient demographics are never copied.
const retainedTags = ['SOPClassUID', 'Modality', 'ImageType', 'Rows', 'Columns', 'SamplesPerPixel',
  'PhotometricInterpretation', 'BitsAllocated', 'BitsStored', 'HighBit', 'PixelRepresentation', 'PixelData',
  'PixelSpacing', 'ImagePositionPatient', 'ImageOrientationPatient', 'SliceThickness', 'SpacingBetweenSlices',
  'RescaleIntercept', 'RescaleSlope', 'RescaleType', 'WindowCenter', 'WindowWidth', 'InstanceNumber',
  'BodyPartExamined', 'PatientPosition', 'ScanningSequence', 'SequenceVariant', 'ScanOptions', 'MRAcquisitionType',
  'RepetitionTime', 'EchoTime', 'EchoTrainLength', 'FlipAngle', 'MagneticFieldStrength', 'KVP'];
export function prepareSeries(source: SeriesManifest, study: Study, patient: Patient): PreparedSeries {
  if (source.modality !== study.modality) throw new Error('Source modality does not match prescription.');
  const directory = join(dicomDataRoot(), 'prepared', study.studyInstanceUid);
  const manifestPath = join(directory, 'manifest.json');
  const existing = readJson<PreparedSeries | null>(manifestPath, () => null);
  if (existing) {
    if (existing.sourceId !== source.id || existing.patientId !== patient.id || existing.issuer !== patient.issuer) throw new Error('Prepared data identity/source cannot change after preparation.');
    return existing;
  }
  mkdirSync(directory, { recursive: true });
  const seriesUid = newUid();
  const instances = source.instances.map((instance, index) => {
    const { tags, bytes } = readDicom(instance.file);
    if (createHash('sha256').update(bytes).digest('hex') !== instance.sha256) throw new Error('Source file changed since validation.');
    const sopInstanceUid = newUid();
    const safe: Record<string, any> = Object.fromEntries(retainedTags.filter(tag => tags[tag] !== undefined).map(tag => [tag, tags[tag]]));
    Object.assign(safe, { SpecificCharacterSet: 'ISO_IR 192', SOPInstanceUID: sopInstanceUid,
      StudyInstanceUID: study.studyInstanceUid, SeriesInstanceUID: seriesUid, FrameOfReferenceUID: `${seriesUid}.1`,
      PatientID: patient.id, IssuerOfPatientID: patient.issuer, PatientName: patient.name.replace(/ /g, '^'),
      PatientBirthDate: patient.dob.replace(/-/g, ''), PatientSex: patient.sex, AccessionNumber: study.accessionNumber,
      StudyID: study.id, StudyDescription: study.examType, SeriesDescription: 'Authorized demonstration copy',
      StudyDate: '20000101', StudyTime: '120000', SeriesNumber: 1, PatientIdentityRemoved: 'YES',
      DeidentificationMethod: 'RadFlow allow-list plus source visual review; not certified PS3.15', BurnedInAnnotation: 'NO',
      RequestAttributesSequence: [{ RequestedProcedureID: study.requestedProcedureId,
        ScheduledProcedureStepID: study.scheduledSteps[0]?.id || `SPS-${study.id}`, AccessionNumber: study.accessionNumber,
        PlacerOrderNumberImagingServiceRequest: study.placerOrderNumber, FillerOrderNumberImagingServiceRequest: study.fillerOrderNumber }] });
    safe._vrMap = { PixelData: Number(safe.BitsAllocated) === 16 ? 'OW' : 'OB' };
    const dict = new data.DicomDict(data.DicomMetaDictionary.denaturalizeDataset({
      TransferSyntaxUID: '1.2.840.10008.1.2.1', MediaStorageSOPClassUID: safe.SOPClassUID,
      MediaStorageSOPInstanceUID: sopInstanceUid, ImplementationClassUID: '2.25.314159265358979323846' }));
    dict.dict = data.DicomMetaDictionary.denaturalizeDataset(safe);
    const file = join(directory, `${index}.dcm`); writeFileSync(file, Buffer.from(dict.write()));
    return { file, sopInstanceUid, sopClassUid: instance.sopClassUid };
  });
  const prepared: PreparedSeries = { studyUid: study.studyInstanceUid, seriesUid, patientId: patient.id,
    issuer: patient.issuer, sourceId: source.id, instances };
  writeJsonAtomic(manifestPath, prepared);
  return prepared;
}

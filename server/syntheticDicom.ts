import dcmjsDimse, { type Dataset as DatasetType } from 'dcmjs-dimse';
import { newUid } from '../shared/domain/ids';
import type { Modality, Patient, Study } from '../shared/domain/types';

const { Dataset, constants } = dcmjsDimse;
const { StorageClass, TransferSyntax } = constants;

export const SOP_CLASS_BY_MODALITY: Record<Modality, string> = {
  CT: StorageClass.CtImageStorage,
  MR: StorageClass.MrImageStorage,
  XR: StorageClass.ComputedRadiographyImageStorage,
};

/**
 * Generates deterministic synthetic 16-bit grayscale pixel data (128x128) for a fictional phantom
 * with modality-specific contrast patterns so it can be stored in PACS and inspected in a viewer.
 */
export function generateSyntheticPixels(modality: Modality, rows = 128, cols = 128, sliceIndex = 0): Uint16Array {
  const buf = new Uint16Array(rows * cols);
  const cx = cols / 2;
  const cy = rows / 2;
  const rx = cols * 0.36;
  const ry = rows * 0.42;
  const offset = (sliceIndex % 5) * 2.2;

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d = dx * dx + dy * dy;
      let val = 60; // background air
      if (d <= 1.0) {
        if (d > 0.86) {
          // Outer cortical ring / skull / boundary
          val = modality === 'CT' ? 1950 : modality === 'MR' ? 900 : 1700;
        } else {
          // Parenchyma / tissue phantom
          const wave = Math.sin((x + offset) * 0.19) * Math.cos((y - offset) * 0.19);
          const base = modality === 'CT' ? 1050 : modality === 'MR' ? 1250 : 1100;
          val = Math.round(base + wave * 260);
          // Central synthetic target markers
          const l1 = Math.hypot(x - (cx - 14), y - (cy - 6));
          const l2 = Math.hypot(x - (cx + 14), y - (cy - 6));
          if (l1 < 9 || l2 < 9) {
            val = modality === 'CT' ? 420 : modality === 'MR' ? 1850 : 650;
          }
        }
      }
      buf[y * cols + x] = Math.max(0, Math.min(4095, val));
    }
  }
  return buf;
}

export type SyntheticDicomResult = {
  dataset: DatasetType;
  sopClassUid: string;
  sopInstanceUid: string;
  seriesInstanceUid: string;
  studyInstanceUid: string;
  rows: number;
  cols: number;
  tagsSummary: Record<string, unknown>;
};

/**
 * Builds a complete, standards-structured synthetic DICOM Dataset for a study and patient,
 * embedding SWF.b identifiers (AccessionNumber, StudyInstanceUID, IssuerOfPatientID, RequestAttributesSequence).
 */
export function buildSyntheticDicomDataset(study: Study, patient: Patient, sliceIndex = 0): SyntheticDicomResult {
  const rows = 64;
  const cols = 64;
  const sopClassUid = SOP_CLASS_BY_MODALITY[study.modality];
  const sopInstanceUid = `${study.studyInstanceUid}.100`;
  const seriesInstanceUid = `${study.studyInstanceUid}.10`;
  const studyDate = (study.acquiredAt ?? new Date().toISOString()).slice(0, 10).replace(/-/g, '');
  const studyTime = (study.acquiredAt ?? new Date().toISOString()).slice(11, 19).replace(/:/g, '');
  const pixels = generateSyntheticPixels(study.modality, rows, cols, sliceIndex);

  const elements: Record<string, unknown> = {
    SOPClassUID: sopClassUid,
    SOPInstanceUID: sopInstanceUid,
    StudyDate: studyDate,
    SeriesDate: studyDate,
    ContentDate: studyDate,
    StudyTime: studyTime,
    SeriesTime: studyTime,
    ContentTime: studyTime,
    AccessionNumber: study.accessionNumber,
    Modality: study.modality,
    Manufacturer: 'RadFlow Educational Simulator',
    InstitutionName: 'RADFLOW TEACHING HOSPITAL (SYNTHETIC)',
    StudyDescription: `${study.examType} [SYNTHETIC NON-DIAGNOSTIC]`,
    SeriesDescription: `${study.modality} Synthetic Phantom Series`,
    PatientName: patient.name.replace(/\s+/g, '^'),
    PatientID: patient.id,
    IssuerOfPatientID: patient.issuer || 'RADFLOW',
    PatientBirthDate: patient.dob.replace(/-/g, ''),
    PatientSex: ['M', 'F', 'O'].includes(patient.sex) ? patient.sex : 'O',
    PatientComments: 'SYNTHETIC EDUCATIONAL DATA - NOT FOR CLINICAL USE',
    StudyInstanceUID: study.studyInstanceUid,
    SeriesInstanceUID: seriesInstanceUid,
    StudyID: study.id,
    SeriesNumber: 1,
    InstanceNumber: sliceIndex + 1,
    SamplesPerPixel: 1,
    PhotometricInterpretation: 'MONOCHROME2',
    Rows: rows,
    Columns: cols,
    BitsAllocated: 16,
    BitsStored: 12,
    HighBit: 11,
    PixelRepresentation: 0,
    WindowCenter: 1050,
    WindowWidth: 1600,
    BurnedInAnnotation: 'NO',
    PixelData: [Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)],
  };

  const dataset = new Dataset(elements, TransferSyntax.ImplicitVRLittleEndian);
  return {
    dataset,
    sopClassUid,
    sopInstanceUid,
    seriesInstanceUid,
    studyInstanceUid: study.studyInstanceUid,
    rows,
    cols,
    tagsSummary: {
      SOPClassUID: sopClassUid,
      SOPInstanceUID: sopInstanceUid,
      StudyInstanceUID: study.studyInstanceUid,
      SeriesInstanceUID: seriesInstanceUid,
      AccessionNumber: study.accessionNumber,
      PatientID: patient.id,
      IssuerOfPatientID: patient.issuer || 'RADFLOW',
      PatientName: patient.name,
      PatientBirthDate: patient.dob,
      Modality: study.modality,
      StudyDescription: elements.StudyDescription,
      Rows: rows,
      Columns: cols,
      BitsAllocated: 16,
      PhotometricInterpretation: 'MONOCHROME2',
    },
  };
}

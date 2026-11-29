import { readFileSync } from 'node:fs';
import { importSeries, type Provenance } from '../server/realDicom';
const [folder, provenancePath] = process.argv.slice(2);
if (!folder || !provenancePath) throw new Error('Usage: npm run data:import -- <DICOM-folder> <provenance.json>');
const result = importSeries(folder, JSON.parse(readFileSync(provenancePath, 'utf8')) as Provenance);
console.log(JSON.stringify({ id: result.id, modality: result.modality, count: result.instances.length }, null, 2));

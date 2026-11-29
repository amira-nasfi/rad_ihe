# Résultats observés — 29 novembre 2026

## Parcours réellement exécutés

Orthanc (AET `ORTHANC`, DICOM `:4242`, DICOMweb/HTTP `:8042`). RadFlow fonctionne en mode réseau connecté à Orthanc. Le scanner physique est représenté par le laboratoire ; les fichiers CT/MR proviennent d'acquisitions réelles autorisées (volume CT abdominal/pancréas complet de **218 coupes** `512 × 512` et échantillon de référence MR `64 × 64`) associées à des patients fictifs.

| Vérification | Résultat | Preuve / limite |
|---|---|---|
| Domaine et MLLP autonomes | 18 tests réussis | Node natif, sockets MLLP et tests de domaine (`npm run test:core`) |
| TypeScript & Build Vite de production | Réussi | `tsc --noEmit && vite build` génère `dist/` sans erreur |
| Connexion Orthanc | Réussie | `/system` et `C-ECHO`, statut `0x0000`, modalités `CT-01`, `MR-01`, `XR-01`, `RADFLOW_SCU`, `RADFLOW_DISPLAY` déclarées |
| Parcours CT (218 coupes) et MR réseau | 2 scénarios réussis | `npm run demo:verify` : 218 instances CT et 1 instance MR transférées, engagées et vérifiées |
| Admission, prescription, planification | Réussies | MLLP `ADT^A04`, `OMG^O19`, `OMI^O23` et ACK applicatifs `AA` corrélés |
| Worklist et MPPS | Réussis | `C-FIND`, `N-CREATE` (`IN PROGRESS`), `N-SET` (`COMPLETED`) sur `:10404` |
| C-STORE réel multi-coupes | Réussi | 218 instances CT et 1 instance MR acceptées et vérifiées indépendamment dans Orthanc |
| Storage Commitment | Réussi | `N-EVENT-REPORT` asynchrone d'Orthanc, `Transaction UID` et 218 `SOP Instance UIDs` corrélés |
| Q/R DIMSE | Réussi | `C-FIND` puis `C-MOVE`, retour `C-STORE` observé sur `RADFLOW_DISPLAY` |
| Panne contrôlée avant envoi et reprise | Réussie | État `ACQUIRED` conservé ; reprise sur les mêmes données préparées |
| DICOMweb & Pré-chargement 3D 60fps | Réussi | `QIDO-RS`, métadonnées et pré-chargement parallèle des 218 instances `WADO-RS` en mémoire (`Float32Array` HU) |
| Rendu navigateur CT (218 coupes) et MR | Contrôlé | Défilement fluide 60fps, mode Ciné 3D, préréglages cliniques (`Pancreas/Liver`, `Lung`, `Bone`, `Soft Tissue`) et mesure en mm |
| Pixels CT source / archive | Identiques | SHA-256 vérifié entre la source et l'instance archivée dans Orthanc |
| Architecture UX 5 Rôles & Mode Expert | Contrôlée | 5 portails cliniques épurés par défaut (`Technical Details: OFF`) + bascule complète `Technical Details: ON` |
| Conformité IHE complète | Non revendiquée | Limites recensées dans `IHE_MATRIX.md` |

## Examens vérifiés par `npm run demo:verify`

- **Volume CT complet (218 coupes) :**
  - Étude : `VERIFY-CT-1795965054278` (`CT complete series demo`)
  - Study Instance UID : `2.25.254884151996049587956159619356172928385`
  - Nombre d'instances : **218 coupes** (`512 × 512`, 16 bits, triées géométriquement par `ImagePositionPatient`)
- **Échantillon de référence IRM :**
  - Étude : `VERIFY-MR-1795965120266`
  - Study Instance UID : `2.25.304707430377150405718140949631296200878`
  - Nombre d'instances : **1 coupe** (`64 × 64`)

## Vidéos de démonstration et reproduction

- `docs/radflow_clinical_and_technical_demo.mp4` (et `.webm`) : démonstration vidéo complète enregistrée en direct dans le navigateur montrant successivement les **5 étapes du workflow clinique** par rôle (avec la séquence 3D de 218 coupes CT, le mode Ciné, les préréglages de fenêtrage et les filtres multi-critères) puis l'activation de **`Technical Details: ON`** (Moniteur IHE, diagramme de séquence, tests serveurs MLLP/DIMSE et sécurité ATNA/IUA).
- `docs/RadFlow_demo_reelle_CT_Orthanc.mp4` : démonstration commentée du parcours réseau Orthanc.

Avec les services lancés et les sources importées dans `.radflow-data/` :

```powershell
npm run demo:verify
npm run build
```

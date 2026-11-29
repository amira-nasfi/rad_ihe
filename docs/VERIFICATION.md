# Résultats observés — 29 novembre 2026

## Parcours réellement exécutés

Orthanc 1.12.4, AET ORTHANC, DICOM :4242, DICOMweb/HTTP :8042. RadFlow fonctionne en mode Orthanc. Le scanner physique est représenté par le laboratoire ; les fichiers CT/MR sont de vrais échantillons d’acquisition. Une coupe originale par source, patients fictifs.

| Vérification | Résultat | Preuve / limite |
|---|---|---|
| Domaine et MLLP autonomes | 18 tests réussis | Node natif, sockets MLLP et tests de domaine |
| TypeScript | Réussi | tsc --noEmit, puis étape tsc de npm run build |
| Connexion Orthanc | Réussie | /system et C-ECHO, statut 0x0000 |
| Parcours CT et MR réseau | 2 scénarios réussis | scripts/verify-demo.ts, sources d’une coupe |
| Admission, prescription, planification | Réussies | MLLP ADT/OMG/OMI et ACK applicatifs corrélés |
| Worklist et MPPS | Réussis | C-FIND, N-CREATE, N-SET sur le service du laboratoire |
| C-STORE réel | Réussi | CT et MR acceptés et vérifiés dans Orthanc |
| Storage Commitment | Réussi | N-EVENT-REPORT d’Orthanc, Transaction UID et SOP UIDs corrélés |
| Q/R DIMSE | Réussi | C-FIND puis C-MOVE, retour C-STORE observé par le vérificateur |
| Panne contrôlée avant envoi et reprise | Réussie | État ACQUIRED conservé ; reprise sur les mêmes données préparées |
| DICOMweb | Réussi | Recherche, métadonnées et récupération d’instances WADO-RS |
| Rendu navigateur CT et MR | Contrôlé | Vrais pixels dans ArchiveViewerModal |
| Fenêtre CT et mesure | Contrôlées | Fenêtre pulmonaire ; distance technique affichée 33,07 mm |
| Pixels CT source / archive | Identiques | SHA-256 : 1add6ede29758c6f0c68f01749ddc6c907e68a312be4eb9da8489e376e0bbd34 |
| Build Vite de production | Bloqué par environnement | esbuild : lecture du dossier parent refusée ; Vite de développement tourne depuis le terminal utilisateur |
| Redémarrage API et Orthanc | Non exécuté | La session ne peut pas arrêter le processus Node lancé par l’utilisateur |
| Volumes complets CT/MR | Non testés | Une coupe réelle par modalité, explicitement déclarée comme échantillon |
| Conformité IHE complète | Non revendiquée | Limites recensées dans IHE_MATRIX.md |

Le correctif de persistance Windows dans stateStore.ts réessaie un renommage atomique transitoirement verrouillé. Les tests de persistance passent, mais le backend utilisateur déjà actif n’a pas été redémarré pour charger ce correctif.

## Examen CT filmé

- Patient fictif : DEMO-CT-ORTHANC-01
- Étude : ST-d5d021cb ; accession ACC-1005
- Study Instance UID : 2.25.8282177009409874906150073118702036839
- SOP Instance UID : 2.25.40062081544901896991488369750864888089
- Dimensions : 512 × 512 ; PixelSpacing 0,661468 mm
- Comptage : 1 attendue, 1 acceptée, 1 vérifiée, 0 refusée

## Artefacts et reproduction

La vidéo docs/RadFlow_demo_reelle_CT_Orthanc.mp4 assemble les captures du parcours exécuté avec des légendes. Elle ne montre pas une acquisition effectuée en direct par un scanner physique.

Les détails de contrôle restent dans presentation-work/real-demo/evidence.json et la trace CT dans presentation-work/real-demo/trace-CT-Orthanc.json. Les provenances et licences accompagnent les données sous .radflow-data/.

Avec les services lancés et les sources conservées :

```powershell
node --experimental-transform-types --import ./scripts/typescript-loader.mjs scripts/verify-demo.ts
node presentation-work/real-demo/verify-pixels.mjs
```

Les scénarios de vérification créent de nouveaux examens fictifs. Aucun objet source n’est supprimé automatiquement.

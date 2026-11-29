# RadFlow — laboratoire IHE Radiologie

Application React/TypeScript + Fastify : prescription, worklist, MPPS, transfert DICOM, engagement de stockage et affichage. Deux modes : simulation hors ligne et réseau avec Orthanc persistant.

**Validation actuelle :** 18 tests de domaine/MLLP passent et le typecheck TypeScript passe. Les parcours réseau CT et MR sur Orthanc ont été exécutés avec une coupe de référence réelle par modalité : transfert, engagement de stockage, Q/R DIMSE et affichage navigateur. Les pixels CT source et archivés ont le même SHA-256. Cette validation ne couvre pas des volumes complets ni tous les profils IHE. Le build Vite reste bloqué par les permissions du processus esbuild dans cette session. Voir [les résultats exacts](docs/VERIFICATION.md).

## Lancer

Node 24 recommandé pour les tests autonomes. Démarrer Docker Desktop sous Windows, ou Docker Engine sous Linux.

```powershell
npm ci --cache .npm-cache --no-audit --no-fund
docker compose up -d --wait
npm run data:import -- "C:\demo-data\CT-series" "C:\demo-data\ct-provenance.json"
npm run data:import -- "C:\demo-data\MR-series" "C:\demo-data\mr-provenance.json"
```

Lire [DATA.md](docs/DATA.md) et remplir un fichier de provenance par série. Adapter les chemins sous Linux. Aucune acquisition ni licence supposée n'est intégrée au dépôt.

Dans deux terminaux distincts :

```powershell
npm run dev:server
```

```powershell
npm run dev
```

Ouvrir [RadFlow](http://127.0.0.1:5173), passer à **Live Network Server**, puis **Demo Guide → CT de bout en bout → sélectionner la source → Run / resume scenario**. Refaire avec **IRM de bout en bout**. Dans **PACS**, ouvrir le même examen. Dans **IHE Monitor**, filtrer par étude et exporter sa trace.

Parcours manuel : **Patients → Orders → Network & IHE / Real CT / MR data / Attach → Schedule → Modality / Query Worklist / Start / Complete / Send → Commit → PACS / Open viewer**. Un refus ou une panne bloque la progression ; aucun fantôme n'est généré en remplacement dans le visualiseur réseau.

## Vérifier

```powershell
npm run doctor
npm run test:core
npm test
npm run build
npm run demo:verify
```

`demo:verify` nécessite le backend, Orthanc et deux sources importées. Il crée des examens CT/MR, compare leurs UIDs, injecte une panne avant transfert et contrôle le retour C-MOVE/C-STORE. Ouvrir ensuite les deux études dans le navigateur : le script ne prouve pas le rendu visuel.

Pour le test Orthanc d'instance absente, arrêter le backend pour libérer :10404, garder Orthanc actif :

```powershell
$env:RADFLOW_TEST_ORTHANC='1'
npm run test:orthanc
```

Linux : `RADFLOW_TEST_ORTHANC=1 npm run test:orthanc`.

Pour tester la persistance : relever les UIDs d'un examen confirmé, relancer le backend et faire `docker compose restart orthanc`, puis retrouver les mêmes UIDs dans l'API, le PACS et le visualiseur. Ce contrôle reste non exécuté.

## Services

| Acteur/service | Adresse | Rôle |
|---|---|---|
| Frontend / API | 127.0.0.1:5173 / :3001 | Interface, REST/SSE |
| DSS/Order Filler | 127.0.0.1:12575 | MLLP admission/prescription |
| Order Placer | 127.0.0.1:12576 | Notification du filler |
| Image Manager | 127.0.0.1:12577 | RAD-4 / RAD-13 |
| RIS + PPS Manager groupés | :10404, RADFLOW_RIS | MWL/MPPS |
| Callback engagement | :10404, RADFLOW_SCU | N-EVENT-REPORT |
| Destination Q/R | :10404, RADFLOW_DISPLAY | C-STORE après C-MOVE |
| Archive Orthanc | 127.0.0.1:4242 / :8042, ORTHANC | DICOM / HTTP-DICOMweb |

Le volume Docker conserve le PACS ; `.radflow-data/` conserve état, sources, copies préparées et compteurs. Les UIDs sont stables lors des reprises. Les sources ne sont jamais supprimées automatiquement.

Orthanc utilise une configuration de laboratoire local sans mot de passe partagé dans le dépôt ; ses ports publiés sont liés à 127.0.0.1. Le listener DIMSE doit recevoir les callbacks du conteneur via host.docker.internal ; ne pas l'exposer publiquement. Les variables optionnelles sont dans `.env.example`. Le serveur ne charge pas automatiquement `.env` : exporter les variables ou utiliser `node --env-file=.env --import tsx server/index.ts`. La clé JWT est aléatoire par processus si elle n'est pas fournie.

## Périmètre

Séries CT/MR classiques monochromes, non compressées, à coupes indépendantes. Visualiseur spécifique au projet lisant WADO-RS, tri par position/orientation, pixels signés, rescale, fenêtre/niveau et mesures avec PixelSpacing. OHIF/Cornerstone ne sont pas intégrés ; validation visuelle requise.

L'engagement dépend du N-EVENT-REPORT émis par le répondeur, corrélé par Transaction UID et SOP UIDs. Le Q/R DIMSE RAD-14/RAD-16 est distinct de WIA RAD-129/RAD-107. Un client MLLP externe peut créer des patients et prescriptions. La déduplication HL7 est limitée à la vie du processus.

Réconciliation post-imagerie Orthanc et rejet IOCM effectif restent incomplets et sont bloqués dans le parcours réel. Les fonctions d'horloge, audit, JWT, PIX/PDQ et notes locales restent pédagogiques. Le dialogue complet ORG O20 et toutes les obligations SWF.b ne sont pas implémentés. Aucune conformité IHE ou utilisation clinique n'est revendiquée.

## Documentation

- [Guide HTML](docs/ARCHITECTURE_AND_CLINICAL_GUIDE.html)
- [Script français 5–7 minutes](docs/DEMO_SCRIPT.md)
- [Préparation des données](docs/DATA.md)
- [Matrice profils, acteurs, transactions et preuves](docs/IHE_MATRIX.md)
- [Résultats des vérifications](docs/VERIFICATION.md)
- [Déclaration de périmètre](docs/IHE_INTEGRATION_STATEMENT.md)

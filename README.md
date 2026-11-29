# RadFlow — Plateforme Hospitalière & Laboratoire d'Interopérabilité IHE Radiologie

RadFlow est une plateforme pédagogique et technique de workflow radiologique (**React 19 / TypeScript + Fastify + moteurs HL7 v2.5.1 MLLP & DICOM DIMSE + intégration Orthanc PACS**) qui sépare clairement :
1. **L'expérience clinique hospitalière épurée (5 Rôles · 5 Portails)** : conçue pour suivre un patient de son admission jusqu'à la lecture d'un volume scanner 3D complet de **218 coupes CT** sans encombrement technique.
2. **Le laboratoire d'interopérabilité technique (`Technical Details: ON`)** : permettant d'inspecter à la demande chaque acteur **IHE Scheduled Workflow (SWF.b)**, les trames **HL7 v2.5.1 sur MLLP**, les services **DICOM DIMSE** (`C-ECHO`, `MWL C-FIND`, `MPPS N-CREATE/N-SET`, `C-STORE`, `Storage Commitment N-ACTION/N-EVENT-REPORT`, `C-MOVE`), le proxy **DICOMweb WIA** (`QIDO-RS` / `WADO-RS`) et la sécurité **IHE ITI** (`CT`, `ATNA`, `IUA`).

---

## 1. Architecture Clinique : Les 5 Rôles & 5 Portails Hospitaliers

Par défaut (`Technical Details: OFF`), RadFlow présente uniquement les **5 portails cliniques** avec une barre de sélection de rôle en 1 clic (**`View as:`** avec compteurs de file d'attente en temps réel) :

| Étape | Rôle Clinique (`View as:`) | Portail Hospitalier | Actions Cliniques & Filtres | Acteur IHE & Transactions (Mode Expert) |
| :--- | :--- | :--- | :--- | :--- |
| **1** | **1. Reception** (*Front Desk*) | **`1. Patients`** (*Patient Registration Desk*) | Enregistrement d'un patient, accueil d'urgence trauma en 1 clic, accordéon de fusion de dossiers et **filtres rapides** par catégorie (*All Patients*, *Active Standard*, *Emergency Trauma*, *Merged Records*, *Has Studies*) et par sexe. | `ADT Patient Registration` · **HL7 v2.5.1 MLLP** (`ADT^A04` `RAD-1`, `ADT^A08/A40` `RAD-12`) |
| **2** | **2. Doctor** (*Ordering Doctor*) | **`2. Orders`** (*Doctor's Exam Request Portal*) | Prescription d'un examen (`CT`, `MR`, `XR`) avec indication clinique et priorité (`ROUTINE` / `URGENT`), annulation de demande, et **barre de filtres multi-critères** (*Modality*, *Status*, *Priority*, *Room*). | `Order Placer` · **HL7 v2.5.1 MLLP** (`OMG^O19` `RAD-2`, Notification `RAD-3`) |
| **3** | **3. Scheduler** (*Radiology Scheduler*) | **`3. Schedule`** (*Radiology Scheduling Desk*) | **Liaison directe d'un volume DICOM 3D réel** (*Link Scan Dataset to Exam* — ex. 218 coupes CT), attribution de la salle (`CT-01`, `MR-01`, `XR-01`) et de l'horaire, ou replanification. | `DSS / Order Filler (RIS)` · **HL7 OMI^O23** (`RAD-4`, `RAD-13`) & **DICOM MWL SCP** (`RAD-5`) |
| **4** | **4. Technologist** (*Scanner Technologist*) | **`4. Modality`** (*Scanner Room Console*) | Interrogation de la Worklist de la salle (`Query Worklist`), démarrage du scan (`Start Acquisition` → `IN PROGRESS`), fin ou arrêt d'acquisition (`Complete` / `Discontinue`) et envoi PACS. | `Acquisition Modality` · **DICOM DIMSE** (`MWL` `RAD-5`, `MPPS` `RAD-6/7`, `C-STORE` `RAD-8`, `StgCmt` `RAD-10`) |
| **5** | **5. Radiologist** (*Radiologist*) | **`5. PACS Viewer`** (*PACS Image Viewer Workstation*) | Ouverture du **Visualiseur 3D Multi-Coupes (218 coupes CT)** récupérées depuis Orthanc PACS : pré-chargement 60fps en mémoire, **mode Ciné 3D** (*Play 3D Sequence*), **préréglages cliniques** (*Abdomen/Soft Tissue*, *Pancreas/Liver*, *Lung*, *Bone*, *Brain*) et **mesure calibrée en mm**. | `Image Display & Image Manager/Archive` · **DICOMweb WIA** (`QIDO-RS` `RAD-129`, `WADO-RS` `RAD-107`) & **DICOM Q/R** (`RAD-14/16`) |

---

## 2. Mode Expert & Laboratoires Techniques (`Technical Details: ON`)

Un bouton **`Technical Details: OFF / ON`** dans l'en-tête supérieur (ou la section dépliable **`TECHNICAL LABS ▸`** en bas de la barre latérale) active instantanément la couche d'ingénierie biomédicale et d'interopérabilité :

1. **`Message Log (HL7/DICOM)` (`IHE Monitor`)** :
   - Journal expliqué de toutes les transactions avec **recherche plein texte** dans les trames (`Search messages & payloads`) et filtres par étape IHE (`RAD-1`..`RAD-129`), standard, statut, étude et profil (`SWF.b`, `WIA`).
   - Tiroir d'inspection en 3 onglets (**`1. Message Breakdown`**, **`2. Raw HL7 / DICOM Message`**, **`3. JSON Data`**) et **`2. Visual Actor Flow Diagram`** (diagramme de séquence interactif entre acteurs).
2. **`Server & DICOM Data` (`Network & IHE`)** :
   - Bascule entre **`Local simulation`** (navigateur autonome) et **`Server connected`** (vrais sockets TCP MLLP `:12575`, DIMSE `:10404` et conteneur Docker Orthanc `:4242` / `:8042`).
   - Configuration des `AE Titles` / ports et **5 boutons de diagnostic réseau en direct** (`C-ECHO`, `MWL C-FIND [RAD-5]`, `HL7 MLLP Ping`, `WIA DICOMweb QIDO-RS`, `ITI PIX/PDQ`).
3. **`Security & Audit` (`Security & ATNA`)** :
   - Illustrations pédagogiques des profils **IHE Consistent Time (`CT · ITI-1`)**, **Internet User Authorization (`IUA · ITI-71/102` OAuth 2.0 JWT)** et **Audit Trail and Node Authentication (`ATNA · ITI-20` RFC 3881 DICOM XML)** avec filtres par résultat (`Outcome`) et par rôle (`User Role`).

---

## 3. Démarrage Rapide (Frontend, Backend & Orthanc PACS)

### Prérequis
- **Node.js 22 / 24+**
- **Docker Desktop** (Windows/macOS) ou **Docker Engine** (Linux) pour l'archive Orthanc PACS.

### 1. Installer les dépendances et démarrer Orthanc
```powershell
npm ci --cache .npm-cache --no-audit --no-fund
docker compose up -d --wait
```

### 2. Importer des séries DICOM réelles autorisées (ex. Volume CT 218 coupes + échantillon IRM)
Lire [docs/DATA.md](docs/DATA.md) pour le format du fichier de provenance (`provenance.json`). Les données restent stockées localement dans `.radflow-data/` (ignoré par Git) :
```powershell
npm run data:import -- "C:\chemin\vers\ct-pancreas-series" "C:\chemin\vers\ct-provenance.json"
npm run data:import -- "C:\chemin\vers\mr-series" "C:\chemin\vers\mr-provenance.json"
```

### 3. Lancer le serveur de protocoles (Backend) et l'interface (Frontend)
Dans deux terminaux distincts :
```powershell
# Terminal 1 — Serveur Fastify (:3001), DICOM DIMSE (:10404) et HL7 MLLP (:12575..12577)
npm run dev:server
```
```powershell
# Terminal 2 — Interface React / Vite (http://127.0.0.1:5173)
npm run dev
```
Ouvrir **`http://127.0.0.1:5173/`** et cliquer sur **`Server connected`** en haut à droite pour activer le mode réseau Orthanc.

---

## 4. Topologie des Serveurs & Ports Réseau

| Acteur / Service | Adresse & Port | Protocole & Rôle |
| :--- | :--- | :--- |
| **Frontend Vite** | `http://127.0.0.1:5173` | Interface hospitalière (5 portails cliniques + labs techniques) |
| **API Backend & Proxy DICOMweb** | `http://127.0.0.1:3001` | REST, flux temps réel SSE (`/api/events/stream`) et proxy WADO-RS haute performance |
| **DSS / Order Filler (MLLP)** | `127.0.0.1:12575` | Réception HL7 v2.5.1 `ADT^A04/A08/A40` (`RAD-1`, `RAD-12`) et `OMG^O19` (`RAD-2`) |
| **Order Placer (MLLP)** | `127.0.0.1:12576` | Réception des notifications du filler `OMG^O19` (`RAD-3`) |
| **Image Manager (MLLP)** | `127.0.0.1:12577` | Réception de la planification `OMI^O23` (`RAD-4`, `RAD-13`) |
| **RIS + PPS Manager (DIMSE)** | `127.0.0.1:10404` (`RADFLOW_RIS`) | Worklist `C-FIND` (`RAD-5`) et `MPPS N-CREATE / N-SET` (`RAD-6`, `RAD-7`) |
| **Storage Commitment SCU** | `127.0.0.1:10404` (`RADFLOW_SCU`) | Réception asynchrone du `N-EVENT-REPORT` d'Orthanc (`RAD-10`) |
| **Image Display Q/R SCP** | `127.0.0.1:10404` (`RADFLOW_DISPLAY`) | Réception des instances `C-STORE` issues d'un `C-MOVE` (`RAD-16`) |
| **Archive Orthanc PACS** | `127.0.0.1:4242` / `:8042` (`ORTHANC`) | Stockage `C-STORE` (`RAD-8`), `Storage Commitment` (`RAD-10`), `QIDO-RS` (`RAD-129`) & `WADO-RS` (`RAD-107`) |

---

## 5. Commandes de Vérification & Tests Automatisés

```powershell
npm run doctor        # Vérifie l'environnement Node, les ports et Orthanc
npm run test:core     # Exécute les 18 tests unitaires de domaine et de transport MLLP
npm test              # Suite complète de tests (domaine, MLLP et protocoles DIMSE)
npm run build         # Vérification TypeScript (tsc --noEmit) + build de production Vite
npm run demo:verify   # Exécute de bout en bout les scénarios CT (218 coupes) et MR sur Orthanc
```

---

## 6. Vidéos de Démonstration & Documentation Technique

- **Vidéos de démonstration intégrées (`docs/`) :**
  - [docs/radflow_clinical_and_technical_demo.mp4](docs/radflow_clinical_and_technical_demo.mp4) & [.webm](docs/radflow_clinical_and_technical_demo.webm) — **Démonstration complète** : Parcours clinique à travers les 5 rôles & 5 portails (incluant le défilement 3D des **218 coupes CT**, le mode Ciné, les préréglages de fenêtrage et les filtres), suivi de l'activation du mode **`Technical Details: ON`** (Moniteur IHE, diagramme de séquence, tests serveurs et audit ATNA/IUA).
  - [docs/RadFlow_demo_reelle_CT_Orthanc.mp4](docs/RadFlow_demo_reelle_CT_Orthanc.mp4) — Démonstration commentée du parcours réseau Orthanc et contrôle d'intégrité des pixels.
- **Guides techniques & Références IHE (`docs/`) :**
  - [Guide HTML Complet (Architecture, Parcours Cliniques & Profils IHE)](docs/ARCHITECTURE_AND_CLINICAL_GUIDE.html)
  - [Script de présentation orale (5 à 7 minutes)](docs/DEMO_SCRIPT.md)
  - [Préparation et gouvernance des séries DICOM (`DATA.md`)](docs/DATA.md)
  - [Matrice IHE : Profils → Acteurs → Transactions → Preuves → Limites (`IHE_MATRIX.md`)](docs/IHE_MATRIX.md)
  - [Résultats des vérifications exécutées (`VERIFICATION.md`)](docs/VERIFICATION.md)
  - [Déclaration de périmètre pédagogique (`IHE_INTEGRATION_STATEMENT.md`)](docs/IHE_INTEGRATION_STATEMENT.md)

> **Périmètre & Limites :** RadFlow est un simulateur et laboratoire pédagogique d'interopérabilité radiologique utilisant exclusivement des identités patients fictives et des séries d'acquisition publiques désidentifiées. Aucune certification Connectathon IHE ni utilisation clinique n'est revendiquée.

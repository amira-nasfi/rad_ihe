# Script de Démonstration Française — Parcours Clinique (5 Rôles) & Détails Techniques (5 à 7 minutes)

Préparer d'abord les séries autorisées dans `.radflow-data/` (notamment le volume CT complet de **218 coupes** et l'échantillon IRM), démarrer Orthanc (`:4242` / `:8042`), le serveur backend (`npm run dev:server` sur `:3001`) et le frontend (`npm run dev` sur `http://127.0.0.1:5173`).

---

## Partie 1 — Le Parcours Clinique Hospitalier (Interface Épurée, `Technical Details: OFF`)

**0:00–0:45 — Cadre & Répartition des 5 Rôles (`Overview`).**
« RadFlow est une plateforme pédagogique de workflow radiologique connectée à un vrai serveur HL7/DICOM et à une archive Orthanc PACS. Par défaut (`Technical Details: OFF`), l'interface est épurée comme dans un vrai hôpital : chaque professionnel dispose de son propre portail parmi les **5 Rôles & 5 Portails** (*1. Réception → 2. Médecin → 3. Planificateur → 4. Manipulateur Scanner → 5. Radiologue*). »

**0:45–1:30 — Étape 1 : Réception (`1. Reception` / Portail `1. Patients`).**
Cliquer sur **`1. Reception`** dans la barre `View as:`. Montrer la bannière *Step 1 of 5 — Patient Registration Desk*.
- Enregistrer une nouvelle patiente (ou cliquer sur `+ Quick Emergency Trauma Arrival` et montrer l'accordéon de fusion de dossiers).
- Montrer les **filtres rapides de l'annuaire patient** (*All Patients*, *Active Standard*, *Emergency Trauma*, *Merged Records*, *Has Studies*) et le filtre par sexe.

**1:30–2:15 — Étape 2 : Médecin Prescripteur (`2. Doctor` / Portail `2. Orders`).**
Cliquer sur **`2. Doctor`**. Montrer la bannière *Step 2 of 5 — Doctor's Exam Request Portal*.
- Prescrire un examen **`CT Abdomen & Pancréas 3D`** en priorité **`URGENT`**.
- Dans le tableau des examens, démontrer la **barre de filtres multi-critères** : filtrer par modalité `CT`, par priorité `URGENT`, par statut ou par salle, puis cliquer sur `Clear filters`.

**2:15–3:00 — Étape 3 : Planificateur Radiologie (`3. Scheduler` / Portail `3. Schedule`).**
Cliquer sur **`3. Scheduler`**. Montrer la bannière *Step 3 of 5 — Radiology Scheduling Desk*.
- Dans le panneau **Link Scan Dataset to Exam** directement intégré au planning, associer le volume **`CT — 218 slices (Full 3D Sequence)`** à l'examen prescrit (`Link Dataset to Exam`).
- Cliquer sur **`Schedule`** pour attribuer automatiquement la salle **`CT-01`** et l'horaire de rendez-vous.

**3:00–3:45 — Étape 4 : Manipulateur Scanner (`4. Technologist` / Portail `4. Modality`).**
Cliquer sur **`4. Technologist`**. Montrer la console de la salle `CT-01`.
- Cliquer sur **`Query Worklist`** pour charger les patients planifiés sur `CT-01`.
- Cliquer sur **`Start Acquisition`** (l'examen passe en `IN PROGRESS`), puis sur **`Complete Acquisition`** (`ACQUIRED`), et enfin **`Send to PACS`** (transfert des 218 coupes vers Orthanc et confirmation d'engagement de stockage → `ARCHIVED`).

**3:45–4:45 — Étape 5 : Radiologue & Visualiseur PACS 3D de 218 Coupes (`5. Radiologist` / Portail `5. PACS Viewer`).**
Cliquer sur **`5. Radiologist`**, puis sur **`Open viewer`** sur l'étude CT archivée de 218 coupes.
- Montrer le pré-chargement haute vitesse en haut à droite (`Volume buffered 218/218 slices`).
- Cliquer sur **`Play 3D Sequence`** (mode Ciné 3D) ou faire défiler à la molette à 60fps à travers les **218 coupes anatomiques** triées géométriquement.
- Cliquer sur les **préréglages cliniques de fenêtrage** en 1 clic : **`Pancreas / Liver`**, **`Lung`**, **`Bone`**, **`Abdomen / Soft Tissue`**.
- Cliquer sur **`Measure two points`** et mesurer une distance calibrée en millimètres grâce au `PixelSpacing` DICOM.

---

## Partie 2 — Les Détails Techniques & Laboratoires IHE (`Technical Details: ON`)

**4:45–5:30 — Activation du Mode Expert & Moniteur IHE (`Message Log (HL7/DICOM)`).**
Activer le bouton **`Technical Details: ON`** dans l'en-tête supérieur :
- Montrer que chaque portail clinique affiche désormais son **Acteur IHE SWF.b** et ses transactions (`RAD-1` à `RAD-107`), et que la section **`TECHNICAL LABS ▾`** s'ouvre dans la barre latérale.
- Ouvrir **`Message Log (HL7/DICOM)`** : utiliser la barre de recherche plein texte, puis cliquer sur **`Inspect & Explain`** pour montrer les **4 preuves d'interopérabilité** :
  1. **RAD-1 / RAD-2 / RAD-4 (HL7 v2.5.1 MLLP)** : `MSH-10` et `MSA-2` correspondent avec un ACK applicatif `AA`.
  2. **RAD-5 (DICOM MWL C-FIND)** : la Worklist transporte le `PatientID`, l'`AccessionNumber` et le `StudyInstanceUID` de la prescription.
  3. **RAD-6 / RAD-7 (DICOM MPPS)** : la fin d'acquisition est distincte du transfert d'images.
  4. **RAD-8 / RAD-10 (C-STORE & Storage Commitment)** : Orthanc vérifie les 218 instances et renvoie un `N-EVENT-REPORT` asynchrone confirmant chaque `SOPInstanceUID`.
- Basculer sur l'onglet **`2. Visual Actor Flow Diagram`** pour visualiser le diagramme de séquence entre les acteurs.

**5:30–6:30 — Diagnostics Serveurs, Tolérance aux Pannes & Sécurité (`Server & DICOM Data` & `Security & Audit`).**
- Dans **`Server & DICOM Data`**, lancer **`1. Test DICOM Ping (C-ECHO)`** et **`3. Test HL7 Message (MLLP)`** pour prouver les échanges TCP directs.
- Dans **`Security & Audit`**, tester **`Sync NTP Clock [ITI-1]`**, émettre un jeton JWT **`Get Access Token [ITI-71]`**, filtrer le journal d'audit **ATNA `[ITI-20]`** par rôle et inspecter le message XML RFC 3881 (`Inspect XML`).
- Conclure sur le périmètre : laboratoire pédagogique fidèle aux transactions SWF.b et WIA sur données désidentifiées, sans revendication de conformité clinique IHE.
